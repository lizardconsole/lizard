import type {
  DoctorColumnDescription,
  DoctorDescriptionFinding,
  DoctorRelationshipFinding,
  DoctorTableFinding,
  SchemaTable,
  TableOverride,
  VirtualFk,
} from "@/lib/types";
import { qualifiedName } from "@/lib/utils";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import type { TableIndex } from "./doctor-batches";

export interface RawTableFinding {
  schema: string | null;
  table: string;
  label: string;
  tags: string[];
  note: string;
}

export interface RawDescriptionFinding {
  schema: string | null;
  table: string;
  note: string;
  columns: DoctorColumnDescription[];
}

export interface RawPair {
  from: string;
  to: string;
}

export interface RawRelationshipFinding {
  fromSchema: string | null;
  fromTable: string;
  toSchema: string | null;
  toTable: string;
  pairs: RawPair[];
  label: string | null;
  joinHint: string | null;
  note: string;
}

export interface DoctorFindingsOptions {
  connectionId: string;
  overrides: TableOverride[];
  virtualFks: VirtualFk[];
  maxTagsPerTable: number;
  maxPairs?: number;
  describeAll?: boolean;
}

const DEFAULT_MAX_PAIRS = 4;
const MAX_LABEL_LENGTH = 120;
const MAX_NOTE_LENGTH = 240;
const MAX_TAG_LENGTH = 40;

function clean(value: string | null | undefined, max: number): string {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function pairKey(pairs: RawPair[]): string {
  return pairs.map((p) => `${p.from}>${p.to}`).join(",");
}

function sameColumns(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export class DoctorFindings {
  private readonly seenTables = new Set<string>();
  private readonly seenDescriptions = new Set<string>();
  private readonly seenRelationships = new Set<string>();

  constructor(
    private readonly index: TableIndex,
    private readonly options: DoctorFindingsOptions,
  ) {}

  acceptTables(raw: RawTableFinding[]): DoctorTableFinding[] {
    const accepted: DoctorTableFinding[] = [];
    for (const finding of raw) {
      const table = this.index.get(finding.schema, finding.table);
      if (!table) continue;
      const key = qualifiedName(table.schema, table.name);
      if (this.seenTables.has(key)) continue;

      const label = clean(finding.label, MAX_LABEL_LENGTH);
      if (!label) continue;

      const tags = this.normalizeTags(finding.tags);
      const existing = resolveTableOverride(this.options.overrides, this.options.connectionId, table.schema, table.name);
      const known = new Set((existing?.tags ?? []).map((t) => t.toLowerCase()));
      if (existing?.label === label && tags.every((t) => known.has(t))) continue;

      this.seenTables.add(key);
      accepted.push({
        schema: table.schema,
        table: table.name,
        label,
        tags,
        note: clean(finding.note, MAX_NOTE_LENGTH),
      });
    }
    return accepted;
  }

  acceptDescriptions(raw: RawDescriptionFinding[]): DoctorDescriptionFinding[] {
    const accepted: DoctorDescriptionFinding[] = [];
    for (const finding of raw) {
      const table = this.index.get(finding.schema, finding.table);
      if (!table) continue;
      const key = qualifiedName(table.schema, table.name);
      if (this.seenDescriptions.has(key)) continue;

      const note = this.canDescribe(table.comment) ? clean(finding.note, MAX_NOTE_LENGTH) : "";
      const columns = this.columnDescriptions(table, finding.columns);
      if (!note && columns.length === 0) continue;

      this.seenDescriptions.add(key);
      accepted.push({ schema: table.schema, table: table.name, note, columns });
    }
    return accepted;
  }

  private canDescribe(existing: string | null): boolean {
    return Boolean(this.options.describeAll) || !existing;
  }

  private columnDescriptions(table: SchemaTable, raw: DoctorColumnDescription[]): DoctorColumnDescription[] {
    const helpByColumn = new Map(raw.map((c) => [c.column, clean(c.help, MAX_NOTE_LENGTH)]));
    const described: DoctorColumnDescription[] = [];
    for (const { name, comment } of table.columns) {
      const help = helpByColumn.get(name);
      if (!help || !this.canDescribe(comment)) continue;
      described.push({ column: name, help });
    }
    return described;
  }

  acceptRelationships(raw: RawRelationshipFinding[]): DoctorRelationshipFinding[] {
    const accepted: DoctorRelationshipFinding[] = [];
    for (const finding of raw) {
      const from = this.index.get(finding.fromSchema, finding.fromTable);
      const to = this.index.get(finding.toSchema, finding.toTable);
      if (!from || !to) continue;

      const pairs = this.validPairs(from, to, finding.pairs);
      if (pairs.length === 0) continue;
      if (from === to && pairs.every((p) => p.from === p.to)) continue;
      if (this.declaredAsForeignKey(from, to, pairs)) continue;
      if (this.declaredAsVirtualFk(from, to, pairs)) continue;

      const key = `${qualifiedName(from.schema, from.name)}|${qualifiedName(to.schema, to.name)}|${pairKey(pairs)}`;
      if (this.seenRelationships.has(key)) continue;
      this.seenRelationships.add(key);

      accepted.push({
        fromSchema: from.schema,
        fromTable: from.name,
        toSchema: to.schema,
        toTable: to.name,
        pairs,
        label: clean(finding.label, MAX_LABEL_LENGTH) || null,
        joinHint: clean(finding.joinHint, MAX_NOTE_LENGTH) || null,
        note: clean(finding.note, MAX_NOTE_LENGTH),
        sample: null,
      });
    }
    return accepted;
  }

  unresolved(finding: RawRelationshipFinding): boolean {
    const from = this.index.get(finding.fromSchema, finding.fromTable);
    const to = this.index.get(finding.toSchema, finding.toTable);
    return !from || !to || this.validPairs(from, to, finding.pairs).length === 0;
  }

  private normalizeTags(tags: string[]): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of tags ?? []) {
      const tag = clean(raw, MAX_TAG_LENGTH).toLowerCase();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      out.push(tag);
      if (out.length === this.options.maxTagsPerTable) break;
    }
    return out;
  }

  private validPairs(from: SchemaTable, to: SchemaTable, pairs: RawPair[]): RawPair[] {
    const fromColumns = new Set(from.columns.map((c) => c.name));
    const toColumns = new Set(to.columns.map((c) => c.name));
    const out: RawPair[] = [];
    const seen = new Set<string>();
    for (const pair of pairs ?? []) {
      if (!fromColumns.has(pair.from) || !toColumns.has(pair.to)) return [];
      const key = `${pair.from}>${pair.to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ from: pair.from, to: pair.to });
      if (out.length === (this.options.maxPairs ?? DEFAULT_MAX_PAIRS)) break;
    }
    return out;
  }

  private declaredAsForeignKey(from: SchemaTable, to: SchemaTable, pairs: RawPair[]): boolean {
    const columns = pairs.map((p) => p.from);
    return from.foreignKeys.some(
      (fk) => fk.referencedSchema === to.schema && fk.referencedTable === to.name && sameColumns(fk.columns, columns),
    );
  }

  private declaredAsVirtualFk(from: SchemaTable, to: SchemaTable, pairs: RawPair[]): boolean {
    const key = pairKey(pairs);
    return this.options.virtualFks.some(
      (v) =>
        v.fromConnection === this.options.connectionId &&
        v.fromSchema === from.schema &&
        v.fromTable === from.name &&
        v.toConnection === this.options.connectionId &&
        v.toSchema === to.schema &&
        v.toTable === to.name &&
        pairKey(v.pairs) === key,
    );
  }
}
