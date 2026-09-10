"use client";

// One filter control for every schema tab that has a long list — same look,
// same threshold, same matching. The query lives in the URL (`?q=`), so a
// filtered list survives a reload, is linkable, and carries from a tab's view
// mode into its editor.
import { z } from "zod";
import { Input } from "@/components/ui/input";
import { Filter, X } from "lucide-react";
import { createQuerySchema } from "@/hooks/use-query-schema";

// Below this a filter box is more chrome than help — the list already fits.
export const FILTER_THRESHOLD = 8;

// Long enough that a burst of typing lands as one navigation.
export const TYPING_DEBOUNCE_MS = 200;

const useFilterParams = createQuerySchema({ q: z.string().default("") });

export function useFilterQuery(): [string, (next: string) => void] {
  const [{ q }, set] = useFilterParams(TYPING_DEBOUNCE_MS);
  return [q, (next) => set({ q: next })];
}

interface FilterInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  className?: string;
}

export function FilterInput({ value, onChange, placeholder, className = "w-64" }: FilterInputProps) {
  return (
    <div className={`relative ${className}`}>
      <Filter
        className="size-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
        style={{ color: "var(--muted-foreground-faint)" }}
      />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`h-7 pl-7 text-[12.5px] ${value ? "pr-7" : ""}`}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          title="Clear filter"
          aria-label="Clear filter"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 hover:bg-muted"
          style={{ color: "var(--muted-foreground)" }}
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

// Shared predicate, so a query that matches in a tab's view mode matches the
// same rows in its editor.
export function matchesFilter(query: string, ...fields: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => f?.toLowerCase().includes(q));
}
