import type { FkLabels } from "@/lib/types";
import { getPath, NUL } from "@/lib/utils";

export const FK_KEY_SEP = NUL;

export function fkLabelKey(row: Record<string, unknown>, keyColumns: string[]): string {
  return keyColumns.map((c) => String(getPath(row, c) ?? "")).join(FK_KEY_SEP);
}

export function fkLabelFor(
  fkLabels: FkLabels | undefined,
  column: string,
  row: Record<string, unknown>,
): string | undefined {
  const set = fkLabels?.[column];
  if (!set) return undefined;
  return set.labels[fkLabelKey(row, set.keyColumns)];
}
