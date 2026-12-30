"use client";

import { Check, Copy } from "lucide-react";
import { useCopy } from "@/hooks/copy";
import { Button } from "@/components/button";
import { Field, FieldLabel } from "@/components/ui/field";

interface CopyFieldProps {
  label: string;
  value: string;
}

export function CopyField({ label, value }: CopyFieldProps) {
  const [copyState, copy] = useCopy();
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded-md bg-muted px-2.5 py-1.5 text-xs break-all">{value}</code>
        <Button variant="outline" size="icon-sm" aria-label={`Copy ${label}`} onClick={() => copy(value)}>
          {copyState === copy.state.Copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </Field>
  );
}
