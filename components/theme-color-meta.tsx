"use client";

import { useEffect } from "react";
import { useTheme } from "@/components/use-theme";
import { THEME_COLOR } from "@/lib/theme-color";

export function ThemeColorMeta() {
  const theme = useTheme();
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = THEME_COLOR[theme];
  }, [theme]);
  return null;
}
