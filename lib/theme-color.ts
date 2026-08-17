// Browser chrome theme-color (address bar, PWA title bar) per app theme.
// Deliberately its own constant, not read off --border in globals.css: the
// two happen to match today, but nothing requires the browser chrome to
// track panel borders going forward. Consumed by
// components/theme-color-meta.tsx, the sole owner of the <meta
// name="theme-color"> tag.
export const THEME_COLOR = {
  light: "#e2e8f0",
  dark: "#1e293b",
} as const;
