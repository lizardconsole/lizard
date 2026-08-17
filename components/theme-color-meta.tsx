"use client";

import { useTheme } from "@/components/use-theme";
import { THEME_COLOR } from "@/lib/theme-color";

// Rendered as JSX (not set via a useEffect DOM mutation) so React's own
// metadata hoisting owns the tag: React dedupes <meta name="theme-color">
// across the tree, so this stays correct even when Next re-patches the
// static copy from app/layout.tsx's viewport export on navigation.
export function ThemeColorMeta() {
  const theme = useTheme();
  return <meta name="theme-color" content={THEME_COLOR[theme]} />;
}
