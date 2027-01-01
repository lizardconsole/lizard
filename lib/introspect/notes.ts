import type { ColumnInfo, ColumnOptionEntry, ColumnOverride, TableInfo } from "@/lib/types";
import { isArrayColumn, isNamedEnum, optionLabel, optionValue, resolveOptions, selectOptions } from "./heuristics";

type Note = string | false | null | undefined;

export function notes(...items: Note[]): string | null {
  return items.filter(Boolean).join(" — ") || null;
}

export namespace notes {
  export function label(text: string | null | undefined): Note {
    return text ? `label: "${text}"` : null;
  }

  export function tags(names: string[] | undefined): Note {
    return names?.length ? `tags: ${names.join(", ")}` : null;
  }

  export function widget(column: ColumnInfo, name: ColumnOverride["widget"] | undefined): Note {
    if (isArrayColumn(column) || column.udtName.includes("json")) return null;
    switch (name) {
      case "json":
        return `JSON stored as ${column.udtName}`;
      case "csv":
      case "tag":
        return `comma-separated list stored as ${column.udtName}`;
      default:
        return null;
    }
  }

  export function options(table: TableInfo, column: ColumnInfo, override: ColumnOptionEntry[] | null | undefined): Note {
    if (isNamedEnum(column)) return null;
    const entries = resolveOptions(table, column, override) ?? [];
    const isNative = selectOptions(table, column) !== null;
    const shown = isNative ? entries.filter(optionLabel) : entries;
    return shown.length ? `values: ${shown.map(optionText).join(" | ")}` : null;
  }
}

function optionText(option: ColumnOptionEntry): string {
  const label = optionLabel(option);
  return label ? `${optionValue(option)} = ${label}` : optionValue(option);
}
