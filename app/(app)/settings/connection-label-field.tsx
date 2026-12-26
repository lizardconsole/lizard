"use client";

import { useState, type ChangeEvent } from "react";
import { Pencil } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/dialog";
import { NO_AUTOFILL } from "./no-autofill";

export interface ConnectionLabelFieldProps {
  id: string;
  label: string;
  name: string;
  hint: string;
  placeholder: string;
  onLabelChange(e: ChangeEvent<HTMLInputElement>): void;
  onNameChange(name: string): void;
}

export function ConnectionLabelField({ id, label, name, hint, placeholder, onLabelChange, onNameChange }: ConnectionLabelFieldProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  function openEditor() {
    setDraft(name);
    setEditing(true);
  }

  function save() {
    onNameChange(draft.trim());
    setEditing(false);
  }

  return (
    <div>
      <label className="label" htmlFor={`${id}-label`}>
        Label <span className="font-normal text-muted-foreground">{hint}</span>
      </label>
      <Input id={`${id}-label`} value={label} onChange={onLabelChange} placeholder={placeholder} className="w-full" />
      <div className="mt-1 flex items-center gap-1 text-[12px] text-muted-foreground">
        <span>Name:</span>
        <code className="code text-foreground">{name || "—"}</code>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Change name" title="Change name" onClick={openEditor}>
          <Pencil />
        </Button>
      </div>
      <Dialog
        open={editing}
        onOpenChange={setEditing}
        title="Connection name"
        description="The identifier used in URLs, SQL across connections and AI prompts. Defaults to the label."
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={!draft.trim()}>
              Save
            </Button>
          </>
        }
      >
        <Input
          id={`${id}-name`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (draft.trim()) save();
          }}
          placeholder="connection_name"
          className="w-full"
          autoFocus
          {...NO_AUTOFILL}
        />
      </Dialog>
    </div>
  );
}
