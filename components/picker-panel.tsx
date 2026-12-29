"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface PickerPreset {
  label: string;
  active: boolean;
  onSelect(): void;
}

export interface PickerPanelProps {
  presets: PickerPreset[];
  stacked?: boolean;
  children: ReactNode;
}

export function PickerPanel({ presets, stacked = false, children }: PickerPanelProps) {
  return (
    <div className={cn("flex flex-col", !stacked && "sm:flex-row")}>
      <div className="flex flex-col gap-3 p-3">{children}</div>
      <div
        className={cn(
          "scrollbar-thin flex h-56 flex-col gap-0.5 overflow-y-auto border-t p-2",
          !stacked && "sm:w-44 sm:border-t-0 sm:border-l",
        )}
      >
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            aria-pressed={preset.active}
            className={cn(
              "shrink-0 cursor-pointer rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition-colors hover:bg-accent",
              preset.active && "bg-accent font-medium",
            )}
            onClick={preset.onSelect}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
}
