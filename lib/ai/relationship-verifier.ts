import type { ConnectionConfig, DoctorRelationshipFinding, RelationshipSample } from "@/lib/types";
import type { DBClient } from "@/app/api/database/pool/pools-helper";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { getMongoDb } from "@/app/api/database/mongo/client";
import { Semaphore } from "@/lib/federation/semaphore";
import { TimeoutError, timeout } from "@/lib/promise";
import { errorMessage } from "@/lib/errors";
import { logAiError } from "@/lib/logger";
import { qualifiedName } from "@/lib/utils";
import { matchRatio, mongoProbePipeline, probeSQL, readSample } from "./relationship-probe";

export interface VerifyOptions {
  sampleRows: number;
  minMatchRatio: number;
  concurrency: number;
  timeoutMs: number;
  timezone: string;
  signal: AbortSignal;
}

export interface VerifyResult {
  verified: DoctorRelationshipFinding[];
  rejected: DoctorRelationshipFinding[];
  warnings: string[];
}

const NOTHING: VerifyResult = { verified: [], rejected: [], warnings: [] };

export class RelationshipVerifier {
  constructor(
    private readonly conn: ConnectionConfig,
    private readonly options: VerifyOptions,
  ) {}

  batch(deadline: AbortSignal): RelationshipBatchCheck {
    return new RelationshipBatchCheck(this.conn, this.options, deadline);
  }
}

export class RelationshipBatchCheck implements Disposable {
  private readonly permits: Semaphore;
  private readonly signal: AbortSignal;
  private readonly idle: DBClient[] = [];
  private closed = false;

  constructor(
    private readonly conn: ConnectionConfig,
    private readonly options: VerifyOptions,
    deadline: AbortSignal,
  ) {
    this.permits = new Semaphore(options.concurrency);
    this.signal = AbortSignal.any([options.signal, deadline]);
  }

  async verify(finding: DoctorRelationshipFinding): Promise<VerifyResult> {
    if (this.options.signal.aborted) return NOTHING;
    if (this.signal.aborted) return unchecked(finding, "the batch ran out of time");
    let release: () => void;
    try {
      release = await this.permits.acquire(this.signal);
    } catch {
      return this.options.signal.aborted ? NOTHING : unchecked(finding, "the batch ran out of time");
    }

    const { timeoutMs, minMatchRatio } = this.options;
    const probeSignal = timeout.signal(this.signal, timeoutMs);
    const probe = this.probe(finding, probeSignal);
    probe.then(release, release);
    try {
      const sample = await timeout(probe, timeoutMs, { signal: this.signal });
      if (!sample) return unchecked(finding, "this field path can't be checked against the data");
      const sampled = { ...finding, sample };
      if (matchRatio(sample) < minMatchRatio) return { verified: [], rejected: [sampled], warnings: [] };
      return { verified: [sampled], rejected: [], warnings: [] };
    } catch (e) {
      if (this.options.signal.aborted) return NOTHING;
      if (this.signal.aborted) return unchecked(finding, "the batch ran out of time");
      if (!probeSignal.aborted && !isProbeTimeout(e)) {
        logAiError(e);
        return unchecked(finding, errorMessage(e));
      }
      return unchecked(finding, `the check timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
  }

  [Symbol.dispose](): void {
    this.closed = true;
    for (const client of this.idle.splice(0)) client[Symbol.dispose]();
  }

  private async probe(finding: DoctorRelationshipFinding, signal: AbortSignal): Promise<RelationshipSample | null> {
    const { timezone, timeoutMs, sampleRows } = this.options;
    if (this.conn.engine === "mongo") {
      const pipeline = mongoProbePipeline(finding, sampleRows);
      if (!pipeline) return null;
      const db = await getMongoDb(this.conn, "read");
      const [row] = await db.collection(finding.fromTable).aggregate(pipeline, { maxTimeMS: timeoutMs, signal }).toArray();
      return readSample(row);
    }

    const { sql } = probeSQL(getDialect(this.conn.engine), this.conn.name, finding, sampleRows);
    const client = this.idle.pop() ?? (await getClient(this.conn, "read", timezone, { signal }));
    try {
      const res = await client.query(sql, undefined, { signal });
      if (this.closed) client[Symbol.dispose]();
      else this.idle.push(client);
      return readSample(res.rows[0]);
    } catch (e) {
      client[Symbol.dispose]();
      throw e;
    }
  }
}

function unchecked(finding: DoctorRelationshipFinding, reason: string): VerifyResult {
  return { verified: [finding], rejected: [], warnings: [`Kept ${describe(finding)} without a data check — ${reason}.`] };
}

function isProbeTimeout(e: unknown): boolean {
  if (e instanceof TimeoutError) return true;
  return typeof e === "object" && e !== null && "codeName" in e && e.codeName === "MaxTimeMSExpired";
}

function describe(finding: DoctorRelationshipFinding): string {
  const from = finding.pairs.map((p) => p.from).join(", ");
  const to = finding.pairs.map((p) => p.to).join(", ");
  return `${qualifiedName(finding.fromSchema, finding.fromTable)}(${from}) → ${qualifiedName(finding.toSchema, finding.toTable)}(${to})`;
}
