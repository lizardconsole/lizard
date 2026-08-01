"use client";

// View mode of the Settings tab. Each row states the effective value and marks
// whether it was configured or derived — otherwise the two look identical.
import { Card } from "@/components/ui/card";
import { ArrowDownUp, KeyRound, PanelLeft, Search, Tag } from "lucide-react";
import { useSchemaTab } from "../use-schema-tab";

interface Setting {
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  label: string;
  value: string;
  code?: boolean;
  custom: boolean;
}

export default function SettingsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null;

  const ov = meta.tableOverride;
  const settings: Setting[] = [
    { icon: Tag, label: "Label", value: ov?.label || meta.label, custom: !!ov?.label },
    {
      icon: KeyRound,
      label: "Display column",
      value: ov?.displayColumn || meta.displayColumn || "none",
      code: true,
      custom: !!ov?.displayColumn,
    },
    { icon: PanelLeft, label: "Sidebar", value: ov?.hidden ? "hidden" : "visible", custom: !!ov?.hidden },
    {
      icon: Search,
      label: "Global search",
      value: ov?.searchable === false ? "excluded" : "included",
      custom: ov?.searchable === false,
    },
    {
      icon: ArrowDownUp,
      label: "Default sort",
      value: ov?.defaultSort
        ? `${ov.defaultSort} ${ov.defaultSortDir ?? "asc"}`
        : "last date/timestamp column, newest first",
      code: !!ov?.defaultSort,
      custom: !!ov?.defaultSort,
    },
  ];

  // Only for a table with no real key — otherwise Constraints already shows it.
  if (!meta.hasRealKey) {
    settings.push({
      icon: KeyRound,
      label: "Configured key",
      value: ov?.primaryKey?.length ? ov.primaryKey.join(", ") : "none — rows can't be edited or deleted",
      code: !!ov?.primaryKey?.length,
      custom: !!ov?.primaryKey?.length,
    });
  }

  return (
    <Card className="overflow-hidden">
      {settings.map(({ icon: Icon, label, value, code, custom }, i) => (
        <div
          key={label}
          className="flex items-center justify-between gap-4 px-3.5 py-2.5"
          style={i > 0 ? { borderTop: "1px solid var(--border)" } : undefined}
        >
          <span className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
            <Icon className="size-3.5" style={{ color: "var(--muted-foreground-faint)" }} />
            {label}
          </span>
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
        </div>
      ))}
    </Card>
  );
}
