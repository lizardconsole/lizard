"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { NullValue } from "@/components/browse/null-value";

interface RedactedValueProps {
  value: unknown;
}

export function RedactedValue({ value }: RedactedValueProps) {
  const [revealed, setRevealed] = useState(false);

  if (value == null) {
    return <NullValue />;
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={revealed ? undefined : "tracking-[.2em]"}>{revealed ? String(value) : "••••••••"}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setRevealed((r) => !r);
        }}
        className="text-muted-foreground hover:text-foreground shrink-0"
        title={revealed ? "Hide" : "Show"}
      >
        {revealed ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
      </button>
    </span>
  );
}
