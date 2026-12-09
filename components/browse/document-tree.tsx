"use client";

import { useState, type ReactNode } from "react";
import { JSONTree, type KeyPath } from "react-json-tree";
import { RedactedValue } from "./redacted-value";
import { BSON_KIND_LABELS, bsonScalar, containerEntries, maskPaths, toRelaxed, type BsonKind, type BsonScalar } from "./bson-value";

const COLLECTION_PAGE = 50;
const LONG_STRING = 300;
const NO_REDACTION: ReadonlySet<string> = new Set();

const KIND_COLORS: Partial<Record<BsonKind, string>> = {
  string: "var(--success)",
  objectId: "var(--primary)",
  uuid: "var(--primary)",
  date: "var(--info)",
  int: "var(--info)",
  long: "var(--info)",
  double: "var(--info)",
  decimal: "var(--info)",
  number: "var(--info)",
  boolean: "var(--warning)",
  null: "var(--muted-foreground-faint)",
};

const PALETTE = {
  scheme: "lizard",
  author: "lizard",
  base00: "transparent",
  base01: "var(--muted)",
  base02: "var(--border)",
  base03: "var(--muted-foreground-faint)",
  base04: "var(--muted-foreground)",
  base05: "var(--foreground)",
  base06: "var(--foreground)",
  base07: "var(--foreground)",
  base08: "var(--muted-foreground-faint)",
  base09: "var(--info)",
  base0A: "var(--warning)",
  base0B: "var(--success)",
  base0C: "var(--info)",
  base0D: "var(--muted-foreground)",
  base0E: "var(--primary)",
  base0F: "var(--destructive)",
};

const THEME = {
  extend: PALETTE,
  tree: { margin: 0, padding: 0 },
  label: { color: "var(--foreground)", fontWeight: 500 },
};

class RedactedField {
  constructor(readonly original: unknown) {}
}

function redact(original: unknown): RedactedField {
  return new RedactedField(original);
}

function isWrapper(value: unknown, ejson: boolean): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value) && bsonScalar(value, ejson) !== null;
}

function redactedText(original: unknown, ejson: boolean): string {
  const scalar = bsonScalar(original, ejson);
  if (scalar) return scalar.text;
  return JSON.stringify(ejson ? toRelaxed(original) : original);
}

function itemSummary(type: string, data: unknown): ReactNode {
  if (type !== "Object" && type !== "Array") return <span>{type}</span>;
  const count = containerEntries(data as Record<string, unknown> | unknown[]).length;
  return <span>{type === "Array" ? `Array (${count})` : `Object (${count} ${count === 1 ? "field" : "fields"})`}</span>;
}

export interface DocumentTreeProps {
  value: unknown;
  expandAll: boolean;
  redacted?: ReadonlySet<string> | undefined;
  ejson?: boolean | undefined;
}

export function DocumentTree({ value, expandAll, redacted = NO_REDACTION, ejson = false }: DocumentTreeProps) {
  function shouldExpand(_keyPath: KeyPath, _data: unknown, level: number): boolean {
    return expandAll || level === 0;
  }
  function isCustomNode(node: unknown): boolean {
    return node instanceof RedactedField || isWrapper(node, ejson);
  }
  function renderValue(raw: unknown, node: unknown): ReactNode {
    if (node instanceof RedactedField) return <RedactedValue value={redactedText(node.original, ejson)} />;
    const scalar = bsonScalar(node, ejson);
    return scalar ? <ScalarText scalar={scalar} /> : String(raw);
  }
  return (
    <JSONTree
      data={maskPaths(value, redacted, redact, ejson)}
      theme={THEME}
      hideRoot
      collectionLimit={COLLECTION_PAGE}
      isCustomNode={isCustomNode}
      valueRenderer={renderValue}
      getItemString={itemSummary}
      shouldExpandNodeInitially={shouldExpand}
    />
  );
}

interface ScalarTextProps {
  scalar: BsonScalar;
}

function ScalarText({ scalar }: ScalarTextProps) {
  const [full, setFull] = useState(false);
  const long = scalar.kind === "string" && scalar.text.length > LONG_STRING;
  const text = long && !full ? `${scalar.text.slice(0, LONG_STRING)}…` : scalar.text;
  return (
    <span title={BSON_KIND_LABELS[scalar.kind]} style={{ color: KIND_COLORS[scalar.kind] ?? "var(--foreground)" }}>
      {scalar.kind === "string" ? `"${text}"` : text}
      {long && (
        <button
          type="button"
          className="ml-1.5 font-sans text-[11.5px] hover:underline"
          style={{ color: "var(--primary)" }}
          onClick={() => setFull(!full)}
        >
          {full ? "show less" : `show all ${scalar.text.length.toLocaleString()} chars`}
        </button>
      )}
    </span>
  );
}
