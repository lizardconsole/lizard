"use client";

// Editable counterpart to RedactedValue: a password-style input with a
// reveal toggle, for any `redacted` column (passwords, tokens, secrets, ...).
// Owns its own reveal state — each field starts masked, independent of
// every other redacted field on the same form.
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

interface RedactedInputProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  name?: string;
  id?: string;
}

export function RedactedInput({ value, onChange, className, name, id }: RedactedInputProps) {
  const [revealed, setRevealed] = useState(false);
  return (
    <InputGroup className={className}>
      <InputGroupInput
        id={id}
        name={name}
        type={revealed ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton size="icon-xs" title={revealed ? "Hide" : "Show"} onClick={() => setRevealed((r) => !r)}>
          {revealed ? <EyeOff /> : <Eye />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
