"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import {
  Combobox,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
} from "@/components/ui/combobox";

const CREATE_PREFIX = "__create__:";

export function matchTagSuggestions(suggestions: string[], selected: string[], search: string): string[] {
  const term = search.trim().toLowerCase();
  return suggestions.filter((t) => !selected.includes(t) && t.toLowerCase().startsWith(term));
}

interface TagsInputProps {
  value: string[];
  onChange(next: string[]): void;
  suggestions: string[];
  placeholder?: string;
}

export function TagsInput({ value, onChange, suggestions, placeholder = "e.g. billing, on-call…" }: TagsInputProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const suggestionItems = matchTagSuggestions(suggestions, value, search);
  const trimmedSearch = search.trim();
  const showCreate = trimmedSearch !== "" && !value.includes(trimmedSearch) && !suggestionItems.includes(trimmedSearch);
  const listItems = showCreate ? [CREATE_PREFIX + trimmedSearch, ...suggestionItems] : suggestionItems;

  return (
    <Combobox<string, true>
      multiple
      autoHighlight
      items={listItems}
      value={value}
      onValueChange={(next) => {
        const cleaned = next.map((v) => (v.startsWith(CREATE_PREFIX) ? v.slice(CREATE_PREFIX.length) : v));
        onChange([...new Set(cleaned)]);
        setSearch("");
      }}
      inputValue={search}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={setOpen}
      filter={null}
    >
      <ComboboxChips>
        {value.map((tag) => (
          <ComboboxChip key={tag}>{tag}</ComboboxChip>
        ))}
        <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
      </ComboboxChips>
      <ComboboxContent className="w-full min-w-55">
        <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching tags</ComboboxEmpty>
        <ComboboxList>
          {(v: string) =>
            v.startsWith(CREATE_PREFIX) ? (
              <ComboboxItem key={v} value={v} className="text-primary font-medium">
                <Plus className="size-3.5" /> Use &quot;{v.slice(CREATE_PREFIX.length)}&quot;
              </ComboboxItem>
            ) : (
              <ComboboxItem key={v} value={v}>
                {v}
              </ComboboxItem>
            )
          }
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
