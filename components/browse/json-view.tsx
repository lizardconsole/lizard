"use client";

import type { ReactNode } from "react";
import { humanize } from "@/lib/introspect/heuristics";
import { BooleanValue } from "@/components/browse/boolean-value";
import { NullValue } from "@/components/browse/null-value";

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function looksLikeUrl(s: string): boolean {
  return /^https?:\/\/\S+$/i.test(s);
}

interface PrimitiveProps {
  value: unknown;
}

function Primitive({ value }: PrimitiveProps) {
  if (value === null || value === undefined) {
    return <NullValue />;
  }
  if (typeof value === "boolean") {
    return <BooleanValue value={value} variant="tag" />;
  }
  if (typeof value === "number") {
    return <span style={{ color: "var(--info)" }}>{Intl.NumberFormat("en").format(value)}</span>;
  }
  const s = String(value);
  if (looksLikeUrl(s)) {
    return (
      <a href={s} target="_blank" rel="noreferrer" style={{ color: "var(--primary)" }} className="underline break-all">
        {s}
      </a>
    );
  }
  return (
    <span style={{ color: "var(--foreground)" }} className="break-words">
      {s}
    </span>
  );
}

const JSON_TOKEN_RE = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?)|\btrue\b|\bfalse\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

interface JsonSyntaxProps {
  text: string;
}

export function JsonSyntax({ text }: JsonSyntaxProps) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;
  JSON_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = JSON_TOKEN_RE.exec(text))) {
    if (m.index > lastIndex) nodes.push(text.slice(lastIndex, m.index));
    const token = m[0];
    let color = "var(--info)";
    if (token.startsWith('"')) {
      color = /:\s*$/.test(token) ? "var(--primary)" : "var(--success)";
    } else if (token === "true" || token === "false") {
      color = "var(--warning)";
    } else if (token === "null") {
      color = "var(--muted-foreground-faint)";
    }
    nodes.push(
      <span key={key++} style={{ color }}>
        {token}
      </span>,
    );
    lastIndex = m.index + token.length;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return <>{nodes}</>;
}

interface KeyLabelProps {
  name: string;
}

function KeyLabel({ name }: KeyLabelProps) {
  return (
    <span className="text-[11px] font-medium uppercase tracking-wide shrink-0" style={{ color: "var(--muted-foreground-faint)" }}>
      {humanize(name)}
    </span>
  );
}

interface JsonViewProps {
  value: unknown;
  depth?: number;
}

export function JsonView({ value, depth = 0 }: JsonViewProps) {
  if (value === null || value === undefined) return <Primitive value={value} />;

  if (Array.isArray(value)) {
    if (value.length === 0) return <span style={{ color: "var(--muted-foreground-faint)" }}>—</span>;
    const allPrimitive = value.every((v) => v === null || typeof v !== "object");
    if (allPrimitive) {
      return (
        <div className="flex flex-wrap gap-1">
          {value.map((v, i) => (
            <span key={i} className="tag" style={{ fontSize: 11.5 }}>
              <Primitive value={v} />
            </span>
          ))}
        </div>
      );
    }
    return (
      <div className="space-y-1.5">
        {value.map((v, i) => (
          <div key={i} className="rounded-md border px-2.5 py-2" style={{ borderColor: "var(--border)" }}>
            <div className="text-[10.5px] mb-1" style={{ color: "var(--muted-foreground-faint)" }}>
              #{i + 1}
            </div>
            <JsonView value={v} depth={depth + 1} />
          </div>
        ))}
      </div>
    );
  }

  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return <span style={{ color: "var(--muted-foreground-faint)" }}>{"{}"}</span>;
    return (
      <div className="space-y-2">
        {entries.map(([k, v], i) => {
          const nested = isPlainObject(v) || (Array.isArray(v) && v.some((x) => typeof x === "object" && x !== null));
          const divider =
            i > 0 ? { borderTopWidth: 1, borderTopStyle: "dashed" as const, borderTopColor: "var(--border)", paddingTop: 8 } : {};
          if (nested) {
            return (
              <div key={k} className="pl-3 border-l" style={{ borderColor: "var(--input)", ...divider }}>
                <div className="mb-1">
                  <KeyLabel name={k} />
                </div>
                <JsonView value={v} depth={depth + 1} />
              </div>
            );
          }
          return (
            <div key={k} className="flex items-baseline gap-3" style={divider}>
              <span className="w-32 shrink-0">
                <KeyLabel name={k} />
              </span>
              <span className="text-[13px] min-w-0">
                <JsonView value={v} depth={depth + 1} />
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  return <Primitive value={value} />;
}
