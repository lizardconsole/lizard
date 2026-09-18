import type { ConnectionConfig, DoctorRelationshipFinding } from "@/lib/types";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { mapWithConcurrency } from "@/lib/concurrency";
import { withTimeout } from "@/lib/timeout";
import { errorMessage } from "@/lib/errors";
import { logAiError } from "@/lib/logger";
import { matchRatio, probeSql, readSample } from "./relationship-probe";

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

export class RelationshipVerifier {
  constructor(
    private readonly conn: ConnectionConfig,
    private readonly options: VerifyOptions,
  ) {}

  get supported(): boolean {
    return this.conn.engine !== "mongo";
  }

  async verify(candidates: DoctorRelationshipFinding[]): Promise<VerifyResult> {
    if (!this.supported || candidates.length === 0) {
      return { verified: candidates, rejected: [], warnings: [] };
    }

    const dialect = getDialect(this.conn.engine);
    const { signal, timezone, timeoutMs, sampleRows, minMatchRatio, concurrency } = this.options;
    using client = await getClient(this.conn, "read", timezone, { signal });

    const warnings: string[] = [];
    const sampled = await mapWithConcurrency(candidates, concurrency, async (finding) => {
      if (signal.aborted) return finding;
      const { sql } = probeSql(dialect, finding, sampleRows);
      try {
        const res = await withTimeout(client.query(sql, undefined, { signal }), timeoutMs, "Relationship probe", {
          signal,
        });
        return { ...finding, sample: readSample(res.rows[0]) };
      } catch (e) {
        if (signal.aborted) throw e;
        logAiError(e);
        warnings.push(`Couldn't check ${describe(finding)} against the data: ${errorMessage(e)}`);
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

function describe(finding: DoctorRelationshipFinding): string {
  return `${finding.fromSchema}.${finding.fromTable} → ${finding.toSchema}.${finding.toTable}`;
}
