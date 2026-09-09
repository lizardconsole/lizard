"use client";

// The shape of the Settings tab, owned in one place: which settings exist,
// their order, their label and icon. The view and the editor each supply only
// the right-hand side of each row — a value or a control — so a setting sits in
// the same place whichever mode you're in.
import { Card } from "@/components/ui/card";
import { ArrowDownUp, KeyRound, PanelLeft, Search, Tag, Tags, type LucideIcon } from "lucide-react";

export type SettingId = "label" | "displayColumn" | "sidebar" | "search" | "defaultSort" | "configuredKey" | "tags";

const DEFS: Record<SettingId, { label: string; icon: LucideIcon }> = {
  label: { label: "Label", icon: Tag },
  displayColumn: { label: "Display column", icon: KeyRound },
  sidebar: { label: "Sidebar", icon: PanelLeft },
  search: { label: "Global search", icon: Search },
  defaultSort: { label: "Default sort", icon: ArrowDownUp },
  configuredKey: { label: "Configured key", icon: KeyRound },
  tags: { label: "Tags", icon: Tags },
};

const ORDER: SettingId[] = ["label", "displayColumn", "sidebar", "search", "defaultSort", "configuredKey", "tags"];

export interface SettingRow {
  content: React.ReactNode;
  // Optional guidance under the label. The editor uses it to explain a control;
  // the view usually needs nothing.
  hint?: string;
}

// Rows are keyed, not ordered by the caller — the shell walks ORDER itself, so
// neither mode can put a setting somewhere the other doesn't.
interface SettingsListProps {
  rows: Partial<Record<SettingId, SettingRow>>;
}

export function SettingsList({ rows }: SettingsListProps) {
  const present = ORDER.filter((id) => rows[id]);
  return (
    <Card className="container overflow-hidden p-0 gap-0">
      {present.map((id, i) => {
        const { icon: Icon, label } = DEFS[id];
        const row = rows[id]!;
        return (
          <div
            key={id}
            className="grid sm:grid-cols-[minmax(150px,220px)_1fr] items-start sm:items-center gap-1.5 sm:gap-4 px-3.5 py-2.5"
            style={i > 0 ? { borderTop: "1px solid var(--border)" } : undefined}
          >
            <div>
              <span className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                <Icon className="size-3.5" style={{ color: "var(--muted-foreground-faint)" }} />
                {label}
              </span>
              {row.hint && (
                <p className="text-[11px] mt-0.5 pl-5.5" style={{ color: "var(--muted-foreground-faint)" }}>
                  {row.hint}
                </p>
              )}
            </div>
            <div className="min-w-0">{row.content}</div>
          </div>
        );
      })}
    </Card>
  );
}

// A read-only value, with `auto` when it was derived rather than configured.
interface SettingValueProps {
  value: string;
  code?: boolean;
  custom: boolean;
}

export function SettingValue({ value, code, custom }: SettingValueProps) {
  return (
    <span className="flex items-center gap-2 min-w-0">
      <span
        className={`text-[12.5px] truncate ${code ? "code" : ""}`}
        style={{ color: custom ? "var(--foreground)" : "var(--muted-foreground)" }}
        title={value}
      >
        {value}
      </span>
      {!custom && <span className="tag shrink-0">auto</span>}
    </span>
  );
}
