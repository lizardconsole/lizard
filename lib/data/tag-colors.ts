import type { CSSProperties } from "react";
import { NUL } from "@/lib/utils";

const TAG_COLOR_COUNT = 7;

function hashTag(tag: string): number {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const cache = new Map<string, { bg: string; border: string }>();

export function tagColorFor(tags: string[]): { bg: string; border: string } {
  const key = [...tags].sort().join(NUL);
  const cached = cache.get(key);
  if (cached) return cached;
  const idx = (hashTag(key) % TAG_COLOR_COUNT) + 1;
  const value = { bg: `var(--tag-${idx}-bg)`, border: `var(--tag-${idx}-border)` };
  cache.set(key, value);
  return value;
}

export function tagChipStyle(tag: string): CSSProperties {
  const { bg, border } = tagColorFor([tag]);
  return { background: bg, borderColor: border, color: border };
}
