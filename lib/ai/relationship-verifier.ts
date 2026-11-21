import type { ConnectionConfig, DoctorRelationshipFinding, RelationshipSample } from "@/lib/types";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { getMongoDb } from "@/app/api/database/mongo/client";
import { mapWithConcurrency } from "@/lib/concurrency";
import { TimeoutError, withTimeout } from "@/lib/timeout";
import { errorMessage } from "@/lib/errors";
import { logAiError } from "@/lib/logger";
import { matchRatio, mongoProbePipeline, probeSql, readSample } from "./relationship-probe";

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

type Probe = (finding: DoctorRelationshipFinding) => Promise<RelationshipSample | null>;

export class RelationshipVerifier {
  constructor(
    private readonly conn: ConnectionConfig,
    private readonly options: VerifyOptions,
  ) {}

  async verify(candidates: DoctorRelationshipFinding[], deadline: AbortSignal): Promise<VerifyResult> {
    if (candidates.length === 0) return { verified: [], rejected: [], warnings: [] };
    const { timezone, timeoutMs, sampleRows } = this.options;
    const signal = AbortSignal.any([this.options.signal, deadline]);
    if (signal.aborted) return this.unchecked(candidates, "the batch ran out of time");

    if (this.conn.engine === "mongo") {
      const db = await getMongoDb(this.conn, "read");
      return this.run(candidates, signal, async (finding) => {
        const pipeline = mongoProbePipeline(finding, sampleRows);
        if (!pipeline) return null;
        const [row] = await db.collection(finding.fromTable).aggregate(pipeline, { maxTimeMS: timeoutMs, signal }).toArray();
        return readSample(row);
      });
    }

    const dialect = getDialect(this.conn.engine);
    using client = await getClient(this.conn, "read", timezone, { signal });
    return await this.run(candidates, signal, async (finding) => {
      const { sql } = probeSql(dialect, finding, sampleRows);
      const res = await withTimeout(client.query(sql, undefined, { signal }), timeoutMs, "Relationship probe", { signal });
      return readSample(res.rows[0]);
    });
  }

  private failureReason(e: unknown, signal: AbortSignal): string {
    if (signal.aborted) return "the batch ran out of time";
    if (isProbeTimeout(e)) return `the check timed out after ${Math.round(this.options.timeoutMs / 1000)}s`;
    return errorMessage(e);
  }

  unchecked(candidates: DoctorRelationshipFinding[], reason: string): VerifyResult {
    return { verified: candidates, rejected: [], warnings: candidates.map((finding) => keptUnchecked(finding, reason)) };
  }

  private async run(candidates: DoctorRelationshipFinding[], signal: AbortSignal, probe: Probe): Promise<VerifyResult> {
    const { concurrency, minMatchRatio } = this.options;
    const warnings: string[] = [];
    const sampled = await mapWithConcurrency(candidates, concurrency, async (finding) => {
      if (signal.aborted) {
        if (this.options.signal.aborted) return finding;
        warnings.push(keptUnchecked(finding, "the batch ran out of time"));
        return finding;
      }
      try {
        const sample = await probe(finding);
        if (sample) return { ...finding, sample };
        warnings.push(keptUnchecked(finding, "this field path can't be checked against the data"));
        return finding;
      } catch (e) {
        if (this.options.signal.aborted) throw e;
        logAiError(e);
        warnings.push(keptUnchecked(finding, this.failureReason(e, signal)));
        return finding;
      }
    });

    const verified: DoctorRelationshipFinding[] = [];
    const rejected: DoctorRelationshipFinding[] = [];
    for (const finding of sampled) {
      if (finding.sample && matchRatio(finding.sample) < minMatchRatio) rejected.push(finding);
      else verified.push(finding);
    }
    return { verified, rejected, warnings };
  }
}

function keptUnchecked(finding: DoctorRelationshipFinding, reason: string): string {
  return `Kept ${describe(finding)} without a data check — ${reason}.`;
}

function isProbeTimeout(e: unknown): boolean {
  if (e instanceof TimeoutError) return true;
  return typeof e === "object" && e !== null && "codeName" in e && e.codeName === "MaxTimeMSExpired";
}

function describe(finding: DoctorRelationshipFinding): string {
  const from = finding.pairs.map((p) => p.from).join(", ");
  const to = finding.pairs.map((p) => p.to).join(", ");
  return `${finding.fromSchema}.${finding.fromTable}(${from}) → ${finding.toSchema}.${finding.toTable}(${to})`;
}
