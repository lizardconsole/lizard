"use client";

import { useMemo, useState } from "react";
import { ArrowRight, KeyRound } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { Link } from "@/components/link";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { describeColumn, shortType } from "@/lib/introspect/column-details";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import type { ChildrenProps } from "@/lib/types/children-props";
import type { ColumnInfo, ForeignKeyInfo, SchemaDetail } from "@/lib/types";
import { schemaHref } from "./use-schema-param";
import type { ColumnMeta, TableMeta } from "./use-table-meta";

type InfoTab = "overview" | "constraints" | "indexes" | "references";

interface ColumnInfoDialogProps {
  meta: TableMeta;
  schemaMeta: SchemaDetail | undefined;
  column: ColumnMeta;
  onClose(): void;
}

interface DetailRowProps extends ChildrenProps {
  label: string;
}

function DetailRow({ label, children }: DetailRowProps) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-3 py-1.5 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-break-word">{children}</dd>
    </div>
  );
}

function Empty({ children }: ChildrenProps) {
  return <p className="py-2 text-[12.5px] text-muted-foreground">{children}</p>;
}

interface ColumnListProps {
  columns: string[];
  current: string;
}

function ColumnList({ columns, current }: ColumnListProps) {
  return (
    <span className="code text-[12px]">
      {columns.map((name, i) => (
        <span key={name}>
          {i > 0 && ", "}
          <span className={name === current ? "font-semibold text-primary" : undefined}>{name}</span>
        </span>
      ))}
    </span>
  );
}

function typeDescription(col: ColumnInfo): string {
  const parts = [col.dataType];
  if (col.udtName && col.udtName !== col.dataType) parts.push(`(${col.udtName})`);
  if (col.maxLength) parts.push(`max ${col.maxLength} chars`);
  if (col.numeric) {
    const { precision, scale, unsigned } = col.numeric;
    if (precision !== null) parts.push(`precision ${precision}${scale !== null ? `, scale ${scale}` : ""}`);
    if (unsigned) parts.push("unsigned");
  }
  return parts.join(" ");
}

function foreignKeyTarget(fk: ForeignKeyInfo, currentSchema: string): string {
  const schema = fk.referencedSchema === currentSchema ? "" : `${fk.referencedSchema}.`;
  return `${schema}${fk.referencedTable}(${fk.referencedColumns.join(", ")})`;
}

export function ColumnInfoDialog({ meta, schemaMeta, column, onClose }: ColumnInfoDialogProps) {
  const [tab, setTab] = useState<InfoTab>("overview");
  const col = column.col;

  const details = useMemo(
    () =>
      describeColumn({
        table: meta.table,
        column: col.name,
        connectionId: meta.connectionId,
        schemaTables: schemaMeta?.tables ?? [],
        virtualFks: schemaMeta?.virtualFks ?? [],
      }),
    [meta, schemaMeta, col.name],
  );

  const constraintCount = (details.primaryKey ? 1 : 0) + details.uniqueConstraints.length + details.checks.length + (col.nullable ? 0 : 1);
  const referenceCount =
    details.outgoingFks.length + details.incomingFks.length + details.outgoingVirtualFks.length + details.incomingVirtualFks.length;
  const connectionName = (id: string) => (id === meta.connectionId ? meta.connection : id);
  const tableHref = (table: string) => schemaHref({ connection: meta.connection, schema: meta.schema, table, tab: "columns" });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        <span className="flex min-w-0 items-start gap-2">
          {details.primaryKey && <KeyRound className="size-4 text-warning" aria-label="primary key" />}
          <span className="code">{col.name}</span>
          <Badge variant="secondary" className="h-auto min-w-0 shrink justify-start rounded-md text-left whitespace-normal break-all">
            {shortType(col)}
          </Badge>
        </span>
      }
      description={`${meta.table.schema}.${meta.table.name}`}
      resizable
      width="min(92vw, 40rem)"
      height="min(80vh, 32rem)"
      minWidth={340}
      minHeight={240}
    >
      <Tabs value={tab} onValueChange={(value) => setTab(value as InfoTab)}>
        <TabsList size="sm" variant="line">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="constraints">Constraints{constraintCount > 0 ? ` (${constraintCount})` : ""}</TabsTrigger>
          <TabsTrigger value="indexes">Indexes{details.indexes.length > 0 ? ` (${details.indexes.length})` : ""}</TabsTrigger>
          <TabsTrigger value="references">References{referenceCount > 0 ? ` (${referenceCount})` : ""}</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="pt-3">
          <dl className="divide-y">
            <DetailRow label="Name">
              <span className="code">{col.name}</span>
            </DetailRow>
            {column.label !== col.name && <DetailRow label="Label">{column.label}</DetailRow>}
            <DetailRow label="Type">{typeDescription(col)}</DetailRow>
            <DetailRow label="Nullable">{col.nullable ? "Yes" : "No"}</DetailRow>
            {col.default && (
              <DetailRow label="Default">
                <span className="code">{col.default}</span>
              </DetailRow>
            )}
            {(col.isGenerated || col.virtual) && <DetailRow label="Generated">{col.virtual ? "Computed column" : "Yes"}</DetailRow>}
            {col.enumValues && col.enumValues.length > 0 && (
              <DetailRow label="Enum values">
                <span className="flex flex-wrap gap-1">
                  {col.enumValues.map((value) => (
                    <span key={value} className="tag">
                      {value}
                    </span>
                  ))}
                </span>
              </DetailRow>
            )}
            <DetailRow label="Widget">{column.widget}</DetailRow>
            <DetailRow label="Position">{col.ordinal}</DetailRow>
            {col.comment && <DetailRow label="Comment">{col.comment}</DetailRow>}
          </dl>
        </TabsContent>

        <TabsContent value="constraints" className="pt-3 space-y-4">
          {constraintCount === 0 && <Empty>No constraints on this column.</Empty>}
          {!col.nullable && (
            <DetailRow label="Not null">
              <span>Values are required.</span>
            </DetailRow>
          )}
          {details.primaryKey && (
            <DetailRow label="Primary key">
              <ColumnList columns={details.primaryKey} current={col.name} />
            </DetailRow>
          )}
          {details.uniqueConstraints.map((columns) => (
            <DetailRow key={columns.join("\u0000")} label="Unique">
              <ColumnList columns={columns} current={col.name} />
            </DetailRow>
          ))}
          {details.checks.map((check) => (
            <DetailRow key={check.name} label="Check">
              <span className="block code text-[12px]">{check.name}</span>
              <span className="block code text-[12px] text-muted-foreground">{check.expression}</span>
            </DetailRow>
          ))}
        </TabsContent>

        <TabsContent value="indexes" className="pt-3">
          {details.indexes.length === 0 ? (
            <Empty>No index includes this column.</Empty>
          ) : (
            <ul className="divide-y rounded-lg border">
              {details.indexes.map((index) => (
                <li key={index.name} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-[12.5px]">
                  <span className="code">{index.name}</span>
                  <span className="min-w-0 flex-1">
                    (<ColumnList columns={index.columns} current={col.name} />)
                  </span>
                  {index.primary && <span className="tag">primary</span>}
                  {index.unique && !index.primary && <span className="tag">unique</span>}
                  {index.partial && <span className="tag">partial</span>}
                  <span className="tag">{index.method}</span>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="references" className="pt-3 space-y-4">
          {referenceCount === 0 && <Empty>This column has no foreign keys pointing to or from it.</Empty>}
          {details.outgoingFks.map((fk) => (
            <DetailRow key={fk.constraintName} label="References">
              <span className="flex flex-wrap items-center gap-1">
                <ColumnList columns={fk.columns} current={col.name} />
                <ArrowRight className="size-3 text-muted-foreground" />
                <Link href={tableHref(fk.referencedTable)} className="code text-[12px] text-primary hover:underline">
                  {foreignKeyTarget(fk, meta.table.schema)}
                </Link>
              </span>
              <span className="block code text-[11.5px] text-muted-foreground">{fk.constraintName}</span>
            </DetailRow>
          ))}
          {details.incomingFks.map(({ fromTable, fk }) => (
            <DetailRow key={`${fromTable}.${fk.constraintName}`} label="Referenced by">
              <span className="flex flex-wrap items-center gap-1">
                <Link href={tableHref(fromTable)} className="code text-[12px] text-primary hover:underline">
                  {fromTable}({fk.columns.join(", ")})
                </Link>
              </span>
              <span className="block code text-[11.5px] text-muted-foreground">{fk.constraintName}</span>
            </DetailRow>
          ))}
          {details.outgoingVirtualFks.map((vfk) => (
            <DetailRow key={vfk.id} label="Virtual FK">
              <span className="code text-[12px]">{vfkSummary(vfk, connectionName)}</span>
            </DetailRow>
          ))}
          {details.incomingVirtualFks.map(({ fromTable, vfk }) => (
            <DetailRow key={`${fromTable}.${vfk.id}`} label="Virtual FK from">
              <Link href={tableHref(fromTable)} className="code text-[12px] text-primary hover:underline">
                {fromTable}({vfk.pairs.map((pair) => pair.from).join(", ")})
              </Link>
            </DetailRow>
          ))}
        </TabsContent>
      </Tabs>
    </Dialog>
  );
}
