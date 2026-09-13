"use client";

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
