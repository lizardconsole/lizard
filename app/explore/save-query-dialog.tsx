"use client";

// Shared "Save query" dialog for both the SQL tab and the Ask AI tab —
// collects a name, freeform tags (a federated query has no single table/
// connection to group under, unlike a per-table SavedView, so tags are how
// a large query library stays browsable), and shared-vs-private, then hands
// the result back to the caller to actually POST (each tab knows its own
// target/connections/sql/dialect/nlPrompt).
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import type { SavedQuery } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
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

// Suggestions are every tag already used across saved queries this user can
// see — there's no per-column distinct-values endpoint to reuse here (unlike
// components/browse/tag-input.tsx, which is scoped to one table's column),
// since a saved query's tags have no backing table at all.
function TagsInput({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const { data: saved } = useQuery<SavedQuery[]>({
    queryKey: ["saved-queries"],
    queryFn: async () => (await fetch("/api/saved-queries")).json(),
  });
  const allTags = [...new Set((saved ?? []).flatMap((q) => q.tags))].sort();

  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const suggestionItems = allTags.filter((t) => !value.includes(t) && t.toLowerCase().includes(search.toLowerCase()));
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
        <ComboboxChipsInput placeholder={value.length ? "" : "e.g. billing, on-call…"} />
      </ComboboxChips>
      <ComboboxContent className="w-full min-w-55">
        <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching tags</ComboboxEmpty>
        <ComboboxList>
          {(v: string) =>
            v.startsWith(CREATE_PREFIX) ? (
              <ComboboxItem key={v} value={v} className="text-primary font-medium">
                <Plus className="size-3.5" /> Use "{v.slice(CREATE_PREFIX.length)}"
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

export function SaveQueryDialog({
  open,
  onOpenChange,
  defaultName = "",
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultName?: string;
  onSave: (input: { name: string; shared: boolean; tags: string[] }) => Promise<void>;
}) {
  const [name, setName] = useState(defaultName);
  const [tags, setTags] = useState<string[]>([]);
  const [shared, setShared] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Re-seed the name suggestion each time the dialog opens for a new query —
  // it stays empty/whatever the user typed while it's open.
  const [openedFor, setOpenedFor] = useState(defaultName);
  if (open && openedFor !== defaultName) {
    setOpenedFor(defaultName);
    setName(defaultName);
    setTags([]);
    setShared(true);
    setError(null);
  }

  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), shared, tags });
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Save query</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div>
            <label className="label">Name</label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
              placeholder="e.g. Weekly active users by plan"
            />
          </div>
          <div>
            <label className="label">Tags</label>
            <TagsInput value={tags} onChange={setTags} />
          </div>
          <label className="flex items-center justify-between text-[13px] cursor-pointer">
            <span>
              Shared with everyone
              <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                Off saves it privately — only you (or an admin) can see or run it.
              </p>
            </span>
            <Switch checked={shared} onCheckedChange={setShared} />
          </label>
          {error && (
            <p className="text-[12.5px]" style={{ color: "var(--destructive)" }}>
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!name.trim() || saving} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
