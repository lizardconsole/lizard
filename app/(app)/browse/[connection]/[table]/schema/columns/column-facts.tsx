"use client";

// One vocabulary for "what is this column", shared by the Columns tab's view
// and edit modes so a column reads the same in both.
import Link from "next/link";
import type { ColumnInfo } from "@/lib/types";
import { schemaHref } from "@/components/browse/use-schema-param";
import { widgetIcons, type Widget } from "@/lib/data/widgets";
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, ShieldAlert, Wand2 } from "lucide-react";

// Where a column points: real FK or virtual FK, possibly another connection.
export interface ColumnRef {
  connection: string;
  schema: string | undefined;
  table: string;
  column: string;
}

interface ColumnHeaderProps {
  col: ColumnInfo;
  isPk: boolean;
  // A real rename only — callers compare against humanize(col.name) first.
  label?: string;
  // Edit-mode controls that belong on the name line (reorder).
  actions?: React.ReactNode;
}

export function ColumnHeader({ col, isPk, label, actions }: ColumnHeaderProps) {
  // A custom label leads (it's what a reader actually wants to know); the
  // real column name — which can be a long raw SQL expression for a
  // computed column — drops to a second, more space-tolerant row instead of
  // competing with the label for the same line. No custom label means
  // there's nothing to show below, so the name alone stays the title.
  const hasLabel = !!label && label !== col.name;
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isPk && (
            <KeyRound className="size-3.5 shrink-0" style={{ color: "var(--warning)" }} aria-label="primary key" />
          )}
          <span
            className={hasLabel ? "font-medium truncate" : "code font-medium truncate"}
            style={{ fontSize: 12.5 }}
            title={hasLabel ? label : col.name}
          >
            {hasLabel ? label : col.name}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="tag max-w-40 truncate" style={{ color: "var(--foreground)" }} title={col.dataType}>
            {col.dataType}
          </span>
          {actions}
        </div>
      </div>
      {hasLabel && (
        <div
          className="code truncate mt-0.5"
          style={{ fontSize: 11, color: "var(--muted-foreground)" }}
          title={col.name}
        >
          {col.name}
        </div>
      )}
    </div>
  );
}

interface ColumnFactsProps {
  col: ColumnInfo;
  isUnique?: boolean;
  reference?: ColumnRef | null;
  // Off where space is tight — the edit card puts the comment in a tooltip.
  showComment?: boolean;
}

export function ColumnFacts({ col, isUnique = false, reference, showComment = true }: ColumnFactsProps) {
  const typeDetail = col.enumValues?.length
    ? `enum: ${col.enumValues.join(", ")}`
    : col.numeric
      ? `precision ${col.numeric.precision ?? "—"}, scale ${col.numeric.scale ?? "—"}${col.numeric.unsigned ? ", unsigned" : ""}`
      : col.maxLength
        ? `max ${col.maxLength} chars`
        : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px]">
        {col.nullable ? (
          <Fact>nullable</Fact>
        ) : (
          <span className="font-medium" style={{ color: "var(--foreground)" }}>
            not null
          </span>
        )}
        {isUnique && <Fact>unique</Fact>}
        {typeDetail && (
          <Fact>
            <span className="truncate max-w-56 inline-block align-bottom" title={col.enumValues?.join(", ")}>
              {typeDetail}
            </span>
          </Fact>
        )}
        {col.default && (
          <Fact>
            default{" "}
            <span
              className="code truncate max-w-40 inline-block align-bottom"
              style={{ color: "var(--foreground)" }}
              title={col.default}
            >
              {col.default}
            </span>
          </Fact>
        )}
      </div>

      {reference && (
        <div className="flex items-center gap-1 mt-1.5 min-w-0">
          <ArrowRight className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
          <Link
            // Same section of the other table, as everywhere else that follows
            // a relationship (fk-lists, the graph) — not its data grid.
            href={schemaHref({
              connection: reference.connection,
              schema: reference.schema,
              table: reference.table,
              tab: "columns",
            })}
            className="code truncate hover:underline"
            style={{ fontSize: 11.5, color: "var(--primary)" }}
          >
            {reference.table}.{reference.column}
          </Link>
        </div>
      )}

      {showComment && col.comment && (
        <p className="text-[12px] mt-1.5 wrap-break-word" style={{ color: "var(--muted-foreground)" }}>
          {col.comment}
        </p>
      )}
    </>
  );
}

// The view-mode half of what edit mode offers as controls.
interface ColumnFlagsProps {
  col: ColumnInfo;
  widget?: Widget;
  hidden: boolean;
  hiddenInGrid?: boolean;
  showOnCard?: boolean;
  readonly: boolean;
  redacted: boolean;
}

export function ColumnFlags({ col, widget, hidden, hiddenInGrid, showOnCard, readonly, redacted }: ColumnFlagsProps) {
  // Almost every column resolves to auto/text — only a distinguishing widget
  // earns a chip.
  const WidgetIcon = widget && widget !== "auto" && widget !== "text" ? widgetIcons[widget] : null;
  if (!WidgetIcon && !col.isGenerated && !hidden && !hiddenInGrid && !showOnCard && !readonly && !redacted) return null;

  return (
    <div className="flex flex-wrap gap-1 mt-2">
      {WidgetIcon && widget && (
        <span className="tag gap-1" style={{ color: "var(--primary)" }} title={`Rendered as a ${widget} field`}>
          <WidgetIcon className="size-2.5" /> {widget}
        </span>
      )}
      {col.isGenerated && (
        <span className="tag gap-1">
          <Wand2 className="size-2.5" /> generated
        </span>
      )}
      {hidden && (
        <span className="tag gap-1" title="Hidden everywhere — grid, cards, and the record pages">
          <EyeOff className="size-2.5" /> hidden
        </span>
      )}
      {hiddenInGrid && !hidden && (
        <span className="tag gap-1" title="Hidden from the grid and cards — still on the record pages">
          <EyeOff className="size-2.5" /> hidden in grid
        </span>
      )}
      {showOnCard && (
        <span className="tag gap-1" title="Shown as a field on kanban/gallery cards">
          <Eye className="size-2.5" /> on card
        </span>
      )}
      {readonly && (
        <span className="tag gap-1">
          <Lock className="size-2.5" /> readonly
        </span>
      )}
      {redacted && (
        <span className="tag gap-1" style={{ color: "var(--destructive)" }}>
          <ShieldAlert className="size-2.5" /> redacted
        </span>
      )}
    </div>
  );
}

// Secondary facts share one tone. Not `--muted-foreground-faint`: that's for
// decoration (arrows, separators), and these are information.
interface FactProps {
  children: React.ReactNode;
}

function Fact({ children }: FactProps) {
  return (
    <span className="inline-flex items-center gap-1 min-w-0" style={{ color: "var(--muted-foreground)" }}>
      {children}
    </span>
  );
}
