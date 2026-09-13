"use client";

import { useRef } from "react";
import { Check } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";

export interface ApplyButtonProps {
  onApply: (signal: AbortSignal) => Promise<unknown>;
  label: string;
  appliedLabel?: string;
  applied?: boolean;
  disabled?: boolean;
  size?: "sm" | "default";
  variant?: "default" | "secondary" | "ghost" | "outline";
}

export function ApplyButton({
  onApply,
  label,
  appliedLabel = "Applied",
  applied = false,
  disabled = false,
  size = "default",
  variant = "default",
}: ApplyButtonProps) {
  const controller = useRef<AbortController | null>(null);

  if (applied) {
    return (
      <span className="inline-flex items-center gap-1 text-[12px] px-2" style={{ color: "var(--success)" }}>
        <Check className="size-3.5" /> {appliedLabel}
      </span>
    );
  }

  return (
    <AsyncButton
      size={size}
      variant={variant}
      disabled={disabled}
      cancelLabel="Cancel"
      onCancel={() => controller.current?.abort()}
      onClick={() => {
        controller.current?.abort();
        const ac = new AbortController();
        controller.current = ac;
        return onApply(ac.signal).catch(() => {});
      }}
    >
      {label}
    </AsyncButton>
  );
}
