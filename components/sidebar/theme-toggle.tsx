"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Sun, Moon, SunMoon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const THEME_CYCLE = ["light", "dark", "system"] as const;
const THEME_ICON = { light: Sun, dark: Moon, system: SunMoon };

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const stored = mounted ? theme : undefined;
  const current = THEME_CYCLE.includes(stored as (typeof THEME_CYCLE)[number])
    ? (stored as (typeof THEME_CYCLE)[number])
    : "system";
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(current) + 1) % THEME_CYCLE.length]!;
  const Icon = THEME_ICON[current];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="sm" aria-label={`Theme: ${current}`} onClick={() => setTheme(next)}>
            <Icon className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent>
        Theme: {current} (click for {next})
      </TooltipContent>
    </Tooltip>
  );
}
