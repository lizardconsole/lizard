"use client";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { blockViewKey, blockViewLabel } from "@/lib/types/dashboard";
import type { Suggestion } from "@/lib/charts/suggest";

export interface ViewSelectorProps {
  suggestions: Suggestion[];
  activeViewKey: string;
  onViewKeyChange: (key: string) => void;
  className?: string;
  size?: "sm" | "md" | "lg";
}

export function ViewSelector({
  suggestions,
  activeViewKey,
  onViewKeyChange,
  className,
  size = "sm",
}: ViewSelectorProps) {
  if (suggestions.length <= 1) return null;

  return (
    <Tabs value={activeViewKey} onValueChange={onViewKeyChange} className={className}>
      <TabsList variant="line" size={size}>
        {suggestions.map((s) => {
          const key = blockViewKey(s.view);
          return (
            <TabsTrigger key={key} value={key}>
              {blockViewLabel(s.view)}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </Tabs>
  );
}
