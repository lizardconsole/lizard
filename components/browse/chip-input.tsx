"use client";

import { useState } from "react";
import { X } from "lucide-react";

interface ChipInputProps {
  value: string;
  onChange: (v: string) => void;
  name?: string;
  id?: string;
}

function chipLabel(item: unknown): string {
  return typeof item === "object" && item !== null ? JSON.stringify(item) : String(item);
}

export function ChipInput({ value, onChange, name, id }: ChipInputProps) {
  let items: unknown[] = [];
  try {
    const parsed = value ? JSON.parse(value) : [];
    if (Array.isArray(parsed)) items = parsed;
  } catch {}
  const [draft, setDraft] = useState("");
  const commit = (raw: string) => {
    const next = raw.trim();
    if (!next) return;
    onChange(JSON.stringify([...items, next]));
    setDraft("");
  };
  return (
    <div className="flex h-auto min-h-8 w-full flex-wrap items-center gap-1 rounded-full border border-input bg-card py-1 px-2.5">
      {items.map((it, i) => (
        <span key={i} className="tag flex max-w-full items-center gap-1" style={{ fontSize: 11.5 }} title={chipLabel(it)}>
          <span className="truncate">{chipLabel(it)}</span>
          <button
            type="button"
            onClick={() => onChange(JSON.stringify(items.filter((_, j) => j !== i)))}
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        id={id}
        name={name}
        className="flex-1 min-w-16 bg-transparent outline-none text-[13px]"
        placeholder={items.length ? "" : "add value…"}
        value={draft}
        onChange={(e) => {
          if (e.target.value.endsWith(",")) commit(e.target.value.slice(0, -1));
          else setDraft(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(draft);
          } else if (e.key === "Backspace" && !draft && items.length) {
            onChange(JSON.stringify(items.slice(0, -1)));
          }
        }}
        onBlur={() => commit(draft)}
      />
    </div>
  );
}
