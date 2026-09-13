"use client";

import { useTheme as useNextTheme } from "next-themes";

export type ThemeName = "dark" | "light";

export function useTheme(): ThemeName {
  const { resolvedTheme } = useNextTheme();
  return resolvedTheme === "light" ? "light" : "dark";
}
