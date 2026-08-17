// Browser chrome theme-color (address bar, PWA title bar) per app theme.
// Deliberately its own constant, not read off --border in globals.css: the
// two happen to match today, but nothing requires the browser chrome to
// track panel borders going forward, and a plain JS constant is usable both
// server-side (app/layout.tsx's Viewport export) and client-side
// (components/theme-color-meta.tsx) with no DOM/CSS access needed at all.
export const THEME_COLOR = {
  light: "#e2e8f0",
  dark: "#1e293b",
} as const;
