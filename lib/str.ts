export type LinesInput = string | false | null | undefined | LinesInput[];

function flattenLines(parts: LinesInput[]): string[] {
  return parts.flatMap((p) => (Array.isArray(p) ? flattenLines(p) : p ? [p] : []));
}

export function lines(...parts: LinesInput[]): string {
  return flattenLines(parts).join("\n");
}
