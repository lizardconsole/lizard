"use client";

// Freeform tag editor: pick from tags already in use, or type a new one.
// Shared by everything that tags something — saved queries, connections — so
// suggestions come in as a prop rather than being fetched here; each caller
// knows where its own tag vocabulary lives.
//
// Distinct from components/browse/tag-input.tsx, which edits a "tag" *column*
// on a row and sources its suggestions from that column's distinct values.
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

// Marks the "use what you typed" row, so a new tag can't be confused with an
// existing one that happens to look like it.
const CREATE_PREFIX = "__create__:";

/**
 * Suggestions matching what's been typed, as a **prefix** — `bill` offers
 * `billing`, but `ling` offers nothing.
 *
 * Prefix rather than substring for two reasons. A tag vocabulary is a set of
 * short deliberate labels, so typing the start of one is how anybody reaches it,
 * and a substring match mostly surfaces coincidental middles (`prod` pulling in
 * `non-prod`) that push the tag actually being typed down the list. It's also
 * the only shape that stays indexable: `LIKE 'text%'` can use an index, while
 * the leading wildcard in `LIKE '%text%'` cannot — so if this lookup ever moves
 * server-side against a large vocabulary, the semantics don't have to change
 * under the user to make it fast.
 *
 * Already-selected tags are excluded; matching is case-insensitive.
 */
export function matchTagSuggestions(suggestions: string[], selected: string[], search: string): string[] {
  const term = search.trim().toLowerCase();
  return suggestions.filter((t) => !selected.includes(t) && t.toLowerCase().startsWith(term));
}

export function TagsInput({
  value,
  onChange,
  suggestions,
  placeholder = "e.g. billing, on-call…",
}: {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions: string[];
  placeholder?: string;
}) {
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
