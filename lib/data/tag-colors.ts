import type { CSSProperties } from "react";
import { NUL } from "@/lib/utils";

const TAG_COLOR_COUNT = 18;

interface TagColors {
  bg: string;
  border: string;
}

function hashTag(tag: string): number {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const cache = new Map<string, TagColors>();

export function tagColorFor(tags: string[]): TagColors {
  const key = tags.toSorted().join(NUL);
  let value = cache.get(key);
  if (!value) {
    const idx = (hashTag(key) % TAG_COLOR_COUNT) + 1;
    value = { bg: `var(--tag-${idx}-bg)`, border: `var(--tag-${idx}-border)` };
    cache.set(key, value);
  }
  return value;
}

export function tagChipStyle(tag: string): CSSProperties {
  const { bg, border } = tagColorFor([tag]);
  return { background: bg, borderColor: border, color: border };
}

const TAG_LINE_OPACITY = 40;
const TAG_FILL_OPACITY = 18;

export function tagRowStyle(tags: string[]): CSSProperties {
  const { border } = tagColorFor(tags);
  return {
    "--tag-color": border,
    "--tag-line": `color-mix(in oklch, ${border} ${TAG_LINE_OPACITY}%, transparent)`,
    "--tag-fill": `color-mix(in oklch, ${border} ${TAG_FILL_OPACITY}%, transparent)`,
  } as CSSProperties;
}
