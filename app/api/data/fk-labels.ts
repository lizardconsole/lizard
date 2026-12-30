import type { ConnectionConfig, FkLabels, SchemaTable } from "@/lib/types";
import type { QueryOptions } from "./types";
import { getClient } from "@/app/api/database";
import { mongoFkLookup } from "@/app/api/database/mongo/fk-lookup";
import { getDialect } from "@/app/api/database/registry";
import { fkLabelKey, FK_KEY_SEP } from "@/lib/data/fk-labels";
import { Table } from "@/lib/data/table";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { findSchemaIn } from "@/lib/introspect/catalog-index";
import { hasColumn, promoteColumns } from "@/lib/introspect/heuristics";
import { resolveToSchema, vfkMatchesSource } from "@/lib/introspect/virtual-fk";
import { getColumnOverrides, getConnection, listVirtualFksForConnection } from "@/lib/metadata/store";
import { requestTimezone } from "@/lib/timezone";
import { getPath } from "@/lib/utils";
import { displayColumnFor } from "./table-columns";

interface FkColumnPair {
  from: string;
  to: string;
}

interface LabelConstant {
  toColumn: string;
  side?: "source" | "target";
  value: string;
}

interface LabelJob {
  displayColumn: string;
  targetConn: ConnectionConfig;
  schema: string | null;
  table: string;
  pairs: FkColumnPair[];
  constants: LabelConstant[];
}

async function labelJobsFor(conn: ConnectionConfig, table: SchemaTable): Promise<LabelJob[]> {
  const jobs: LabelJob[] = [];

  for (const fk of table.foreignKeys) {
    const from = fk.columns[0];
    const to = fk.referencedColumns[0];
    if (fk.columns.length !== 1 || !from || !to) continue;
    jobs.push({
      displayColumn: from,
      targetConn: conn,
      schema: fk.referencedSchema,
      table: fk.referencedTable,
      pairs: [{ from, to }],
      constants: [],
    });
  }
  const vfks = (await listVirtualFksForConnection(conn.id)).filter((v) => vfkMatchesSource(v, conn.id, table.schema, table.name));
  for (const v of vfks) {
    if (v.pairs.length === 0) continue;
    const target = await getConnection(v.toConnection);
    if (!target) continue;
    jobs.push({
      displayColumn: v.pairs[0]?.from ?? "",
      targetConn: target,
      schema: resolveToSchema(v, table.schema),
      table: v.toTable,
      pairs: v.pairs.map((p) => ({ from: p.from, to: p.to })),
      constants: v.constants,
    });
  }

  return jobs;
}

export async function labelInputColumns(conn: ConnectionConfig, table: SchemaTable): Promise<string[]> {
  return (await labelJobsFor(conn, table)).flatMap((job) => [
    ...job.pairs.map((p) => p.from),
    ...job.constants.filter((c) => c.side === "source").map((c) => c.toColumn),
  ]);
}

export async function fetchFkLabels(
  conn: ConnectionConfig,
  table: SchemaTable,
  rows: Record<string, unknown>[],
  { signal }: QueryOptions,
): Promise<FkLabels> {
  const out: FkLabels = {};
  if (rows.length === 0) return out;

  const timezone = await requestTimezone();

  const jobs = await labelJobsFor(conn, table);

  const keyColumnsFor = new Map<string, string[]>();
  for (const job of jobs) {
    const discriminators = job.constants.filter((c) => c.side === "source").map((c) => c.toColumn);
    const prev = keyColumnsFor.get(job.displayColumn)?.slice(1) ?? [];
    const merged = [...new Set([...prev, ...discriminators])].sort();
    keyColumnsFor.set(job.displayColumn, [job.displayColumn, ...merged]);
  }

  const SEP = FK_KEY_SEP;

  await Promise.all(
    jobs.map(async (job) => {
      try {
        const keyColumns = keyColumnsFor.get(job.displayColumn)!;

        const seen = new Set<string>();
        const tuples: unknown[][] = [];
        const rowKeysByTuple = new Map<string, Set<string>>();
        for (const r of rows) {
          const matchesSourceConstants = job.constants
            .filter((c) => c.side === "source")
            .every((c) => String(getPath(r, c.toColumn) ?? "") === c.value);
          if (!matchesSourceConstants) continue;

          const vals = job.pairs.map((p) => getPath(r, p.from));
          if (vals.some((v) => v === null || v === undefined)) continue;
          const tupleKey = vals.map((v) => String(v)).join(SEP);
          let rowKeys = rowKeysByTuple.get(tupleKey);
          if (!rowKeys) {
            rowKeys = new Set();
            rowKeysByTuple.set(tupleKey, rowKeys);
          }
          rowKeys.add(fkLabelKey(r, keyColumns));
          if (!seen.has(tupleKey)) {
            seen.add(tupleKey);
            tuples.push(vals);
          }
        }
        if (tuples.length === 0) return;

        const targetCatalog = await getConnectionCatalog(job.targetConn);
        const rawTargetTable = findSchemaIn(targetCatalog, job.schema)?.tables.find((t) => t.name === job.table);
        if (!rawTargetTable) return;
        const targetTable = {
          ...promoteColumns(rawTargetTable, await getColumnOverrides(job.targetConn.id, job.schema, job.table)),
          schema: job.schema,
        };
        for (const p of job.pairs) if (!hasColumn(targetTable, p.to)) return;
        for (const c of job.constants) {
          if (c.side === "source") {
            if (!hasColumn(table, c.toColumn)) return;
          } else {
            if (!hasColumn(targetTable, c.toColumn)) return;
          }
        }

        const display = await displayColumnFor(job.targetConn, targetTable);
        if (!display) return;
        if (job.pairs.length === 1 && display === job.pairs[0]?.to) return;

        const keyCols = job.pairs.map((_, i) => `k${i}`);
        const targetConstants = job.constants.filter((c) => !c.side || c.side === "target");

        let keyToLabel: Map<string, string>;

        if (job.targetConn.engine === "mongo") {
          keyToLabel = await mongoFkLookup(job.targetConn, job.table, targetTable, job.pairs, tuples, targetConstants, display, SEP);
        } else {
          const targetDialect = getDialect(job.targetConn.engine);
          const targetTableSql = new Table(targetTable, targetDialect);
          const params: unknown[] = [];
          const targetExpr = (col: string) => targetTableSql.column(col).ref("t");
          const rowExprs = tuples.map((tuple) => {
            const cols = tuple.map((val) => {
              params.push(val);
              return targetDialect.placeholder(params.length);
            });
            return cols.length === 1 ? cols[0] : `(${cols.join(", ")})`;
          });
          const keyExpr =
            job.pairs.length === 1 ? targetExpr(job.pairs[0]?.to ?? "") : `(${job.pairs.map((p) => targetExpr(p.to)).join(", ")})`;
          const keyClause = `${keyExpr} IN (${rowExprs.join(", ")})`;

          const selectKeys = job.pairs.map((p, i) => `${targetExpr(p.to)} AS k${i}`);
          const constClause = targetConstants.map((c) => {
            params.push(c.value);
            return `${targetExpr(c.toColumn)} = ${targetDialect.placeholder(params.length)}`;
          });
          const where = `WHERE ${[keyClause, ...constClause].join(" AND ")}`;

          const client = await getClient(job.targetConn, "read", timezone, { signal });
          try {
            const fqTable = targetDialect.tableRef(job.targetConn.name, job.schema, job.table);

            const selectDisplay = targetTableSql.column(display).toText("t");

            const res = await client.query(
              `SELECT ${selectKeys.join(", ")}, ${selectDisplay} AS label
               FROM ${fqTable} t
               ${where}`,
              params,
              { signal },
            );

            keyToLabel = new Map<string, string>();
            for (const tr of res.rows) {
              keyToLabel.set(keyCols.map((kc) => String(tr[kc])).join(SEP), tr.label as string);
            }
          } finally {
            client.release();
          }
        }

        const labels: Record<string, string> = {};
        for (const [tupleKey, rowKeys] of rowKeysByTuple) {
          const label = keyToLabel.get(tupleKey);
          if (label == null) continue;
          for (const rowKey of rowKeys) labels[rowKey] = label;
        }
        if (Object.keys(labels).length === 0) return;
        const existing = out[job.displayColumn];
        if (existing) Object.assign(existing.labels, labels);
        else out[job.displayColumn] = { keyColumns, labels };
      } catch {}
    }),
  );
  return out;
}
