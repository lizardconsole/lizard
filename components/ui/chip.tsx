"use client";

import * as React from "react";
import { X } from "lucide-react";
import type { VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { badgeVariants } from "./badge";

function Chip({
  className,
  variant = "outline",
  active,
  onRemove,
  removeLabel = "Remove",
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof badgeVariants> & {
    active?: boolean;
    onRemove?: () => void;
    removeLabel?: string;
  }) {
  return (
    <span
      data-slot="chip"
      data-active={active ? "" : undefined}
      className={cn(
        badgeVariants({ variant }),
        "gap-1 bg-card pr-1 has-[button:last-child:not(:first-child)]:pr-1",
        "data-active:border-primary/40 data-active:bg-primary/10 data-active:text-primary",
        className,
      )}
    >
      <button type="button" className={cn("max-w-32 truncate outline-none", onRemove ? "" : "pr-1")} {...props}>
        {children}
      </button>
      {onRemove && (
        <button
          type="button"
          className="-mr-0.5 shrink-0 rounded-full p-0.5 text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground"
          title={removeLabel}
          aria-label={removeLabel}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

export { Chip };
