"use client";

import Link from "next/link";
import type { ColumnInfo } from "@/lib/types";
import { schemaHref, type ColumnTarget } from "@/components/browse/hooks";
import { widgetIcons, type Widget } from "@/lib/data/widgets";
import { ArrowRight, Eye, EyeOff, KeyRound, Lock, ShieldAlert, Wand2 } from "lucide-react";

interface ColumnHeaderProps {
  col: ColumnInfo;
  isPk: boolean;
  label: string | undefined;
  actions?: React.ReactNode;
}

export function ColumnHeader({ col, isPk, label, actions }: ColumnHeaderProps) {
  const hasLabel = !!label && label !== col.name;
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isPk && <KeyRound className="size-3.5 shrink-0 text-warning" aria-label="primary key" />}
          <span
            className={hasLabel ? "font-medium truncate" : "code font-medium truncate"}
            style={{ fontSize: 12.5 }}
            title={hasLabel ? label : col.name}
          >
            {hasLabel ? label : col.name}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="tag max-w-40 truncate text-foreground" title={col.dataType}>
            {col.dataType}
          </span>
          {actions}
        </div>
      </div>
      {hasLabel && (
        <div className="code truncate mt-0.5 text-[11px] text-muted-foreground" title={col.name}>
          {col.name}
        </div>
      )}
    </div>
  );
}

interface ColumnFactsProps {
  col: ColumnInfo;
  isUnique?: boolean;
  reference?: ColumnTarget | null;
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
          <span className="font-medium text-foreground">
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
            <span className="code truncate max-w-40 inline-block align-bottom text-foreground" title={col.default}>
              {col.default}
            </span>
          </Fact>
        )}
      </div>

      {reference && (
        <div className="flex items-center gap-1 mt-1.5 min-w-0">
          <ArrowRight className="size-3 shrink-0 text-muted-foreground-faint" />
          <Link
            href={schemaHref({
              connection: reference.connection,
              schema: reference.schema,
              table: reference.table,
              tab: "columns",
            })}
            className="code truncate hover:underline text-[11.5px] text-primary"
          >
            {reference.table}.{reference.column}
          </Link>
        </div>
      )}

      {showComment && col.comment && (
        <p className="text-[12px] mt-1.5 wrap-break-word text-muted-foreground">
          {col.comment}
        </p>
      )}
    </>
  );
}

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
  const WidgetIcon = widget && widget !== "auto" && widget !== "text" ? widgetIcons[widget] : null;
  if (!WidgetIcon && !col.isGenerated && !hidden && !hiddenInGrid && !showOnCard && !readonly && !redacted) return null;

  return (
    <div className="flex flex-wrap gap-1 mt-2">
      {WidgetIcon && widget && (
        <span className="tag gap-1 text-primary" title={`Rendered as a ${widget} field`}>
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
        <span className="tag gap-1 text-destructive">
          <ShieldAlert className="size-2.5" /> redacted
        </span>
      )}
    </div>
  );
}

interface FactProps {
  children: React.ReactNode;
}

function Fact({ children }: FactProps) {
  return (
    <span className="inline-flex items-center gap-1 min-w-0 text-muted-foreground">
      {children}
    </span>
  );
}
