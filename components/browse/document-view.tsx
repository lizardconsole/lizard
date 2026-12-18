"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Braces, Check, ChevronsDownUp, ChevronsUpDown, Copy, Eye, ListTree } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { copyText } from "@/lib/clipboard";
import { effectiveKey } from "@/lib/introspect/heuristics";
import type { TableMeta } from "./use-table-meta";
import { JsonSyntax } from "./json-view";
import { DocumentTree } from "./document-tree";
import { getPath } from "@/lib/utils";
import { parseCsvLine } from "@/lib/csv";
import { keyValue, maskPaths, toRelaxed } from "./bson-value";

const REDACTED_MASK = "••••••••";
const COPIED_MS = 1500;

type Row = Record<string, unknown>;

export interface DocumentViewProps {
  meta: TableMeta;
  rows: Row[];
  viewHref: ((row: Row) => string) | undefined;
}

const SKELETON_DOCS = [
  ["w-24", "w-40", "w-32", "w-28"],
  ["w-28", "w-36", "w-44"],
  ["w-20", "w-32", "w-40", "w-24", "w-36"],
  ["w-24", "w-44", "w-28"],
];

export function DocumentSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading documents">
      {SKELETON_DOCS.map((lines, doc) => (
        <div key={doc} className="panel space-y-2 px-3 py-2.5">
          <Skeleton className="h-3 w-2" />
          {lines.map((width, line) => (
            <Skeleton key={line} className={`ml-4 h-3 ${width} opacity-70`} />
          ))}
          <Skeleton className="h-3 w-2" />
        </div>
      ))}
    </div>
  );
}

export function DocumentView({ meta, rows, viewHref }: DocumentViewProps) {
  const redacted = useMemo(() => new Set(meta.columns.filter((c) => c.redacted).map((c) => c.col.name)), [meta]);
  const docs = useMemo(() => {
    const jsonColumns = meta.columns.filter((c) => c.widget === "json").map((c) => c.col.name);
    const csvColumns = meta.columns.filter((c) => c.widget === "csv").map((c) => c.col.name);
    return rows.map((row) => parseStructuredColumns(row, jsonColumns, csvColumns));
  }, [meta, rows]);
  const keyColumns = effectiveKey(meta.table);
  const ejson = meta.engine === "mongo";
  if (rows.length === 0) return null;
  return (
    <div className="space-y-2">
      {rows.map((row, i) => {
        const key = recordKey(keyColumns, row);
        return (
          <DocumentCard
            key={documentKey(key, i)}
            doc={docs[i] ?? row}
            redacted={redacted}
            ejson={ejson}
            href={viewHref && key ? viewHref(key) : undefined}
          />
        );
      })}
    </div>
  );
}

function parseStructuredColumns(row: Row, jsonColumns: string[], csvColumns: string[]): Row {
  if (jsonColumns.length === 0 && csvColumns.length === 0) return row;
  const doc: Row = { ...row };
  for (const name of jsonColumns) {
    const value = doc[name];
    if (typeof value !== "string") continue;
    try {
      doc[name] = JSON.parse(value);
    } catch {}
  }
  for (const name of csvColumns) {
    const value = doc[name];
    if (typeof value === "string") doc[name] = parseCsvLine(value);
  }
  return doc;
}

function recordKey(keyColumns: string[], row: Row): Row | null {
  if (keyColumns.length === 0) return null;
  const key: Row = {};
  for (const col of keyColumns) {
    const value = col in row ? row[col] : getPath(row, col);
    if (value === undefined) return null;
    key[col] = keyValue(value);
  }
  return key;
}

function documentKey(key: Row | null, index: number): string {
  return key ? JSON.stringify(key) : `#${index}`;
}

function maskForCopy(): string {
  return REDACTED_MASK;
}

interface DocumentCardProps {
  doc: Row;
  redacted: ReadonlySet<string>;
  ejson: boolean;
  href: string | undefined;
}

function DocumentCard({ doc, redacted, ejson, href }: DocumentCardProps) {
  const [mode, setMode] = useState<"tree" | "json">("tree");
  const [expandAll, setExpandAll] = useState(false);
  const [treeVersion, setTreeVersion] = useState(0);
  const [copied, setCopied] = useState(false);
  const json = useMemo(
    () => JSON.stringify(maskPaths(ejson ? toRelaxed(doc) : doc, redacted, maskForCopy, ejson), null, 2),
    [doc, redacted, ejson],
  );

  function toggleExpandAll() {
    setExpandAll(!expandAll);
    setTreeVersion((v) => v + 1);
    setMode("tree");
  }

  async function copy() {
    if (!(await copyText(json))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  }

  return (
    <div className="panel group relative px-3 py-2 font-mono text-[12.5px] leading-5">
      <div className="absolute right-2 top-1.5 z-10 flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={expandAll ? "Collapse all" : "Expand all"}
          title={expandAll ? "Collapse all" : "Expand all"}
          onClick={toggleExpandAll}
        >
          {expandAll ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={mode === "tree" ? "Show JSON" : "Show tree"}
          title={mode === "tree" ? "Show JSON" : "Show tree"}
          onClick={() => setMode(mode === "tree" ? "json" : "tree")}
        >
          {mode === "tree" ? <Braces className="size-3.5" /> : <ListTree className="size-3.5" />}
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label="Copy document" title="Copy document" onClick={copy}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </Button>
        {href && (
          <Button variant="ghost" size="icon-xs" aria-label="View" title="View" nativeButton={false} render={<Link href={href} />}>
            <Eye className="size-3.5" />
          </Button>
        )}
      </div>
      {mode === "json" ? (
        <pre className="overflow-x-auto whitespace-pre-wrap break-all pr-24">
          <JsonSyntax text={json} />
        </pre>
      ) : (
        <DocumentTree key={treeVersion} value={doc} expandAll={expandAll} redacted={redacted} ejson={ejson} />
      )}
    </div>
  );
}
