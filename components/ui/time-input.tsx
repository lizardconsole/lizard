"use client";

import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

export interface TimeInputProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  emptyHint: string | undefined;
  className?: string;
}

export function TimeInput({ value, onChange, disabled = false, emptyHint, className }: TimeInputProps) {
  const clearable = !!value && !disabled;

  return (
    <InputGroup className={cn("shrink-0", clearable ? "w-34" : "w-29", className)}>
      <InputGroupInput
        type="time"
        disabled={disabled}
        title={emptyHint}
        placeholder={emptyHint}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {clearable && (
        <InputGroupAddon align="inline-end" className="-ml-2">
          <InputGroupButton
            size="icon-xs"
            title={emptyHint ? `Clear time (${emptyHint})` : "Clear time"}
            aria-label="Clear time"
            onClick={() => onChange("")}
          >
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
