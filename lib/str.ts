export type LinesInput = string | false | null | undefined | LinesInput[];

function flattenLines(parts: LinesInput[]): string[] {
  return parts.flatMap((p) => (Array.isArray(p) ? flattenLines(p) : p ? [p] : []));
}

export function lower(text: string): string {
  return text.toLowerCase();
}

export function limit(text: string, max: number): string {
  return text.slice(0, Math.max(0, max));
}

export function lines(...parts: LinesInput[]): string {
  return flattenLines(parts).join("\n");
}

export namespace lines {
  export function dual(...parts: LinesInput[]): string {
    return flattenLines(parts).join("\n\n");
  }
}
