"use client";

import { X } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { cn } from "@/lib/utils";

export interface TagsFilterProps {
  tags: string[];
  value: string[];
  onChange(next: string[]): void;
  label?: string;
  className?: string;
}

export function TagsFilter({ tags, value, onChange, label = "Filter by tag", className }: TagsFilterProps) {
  if (tags.length === 0) return null;

  const selected = new Set(value);

  function toggle(tag: string) {
    onChange(selected.has(tag) ? value.filter((t) => t !== tag) : [...value, tag]);
  }

  return (
    <div className={cn("mb-4 space-y-1.5", className)}>
      <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
        {label}
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-1 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin max-sm:*:shrink-0">
        {tags.map((tag) => {
          const active = selected.has(tag);
          return (
            <Chip key={tag} active={active} title={active ? `Stop filtering by ${tag}` : `Filter to ${tag}`} onClick={() => toggle(tag)}>
              {tag}
            </Chip>
          );
        })}
        {value.length > 0 && (
          <Chip title="Clear the tag filter" onClick={() => onChange([])}>
            <span className="flex items-center gap-1">
              <X className="size-3" />
              Clear
              <span className="tabular-nums opacity-60">{value.length}</span>
            </span>
          </Chip>
        )}
      </div>
    </div>
  );
}
