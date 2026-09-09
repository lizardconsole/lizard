"use client";

// View mode of the Settings tab. Each row states the effective value and marks
// whether it was configured or derived — otherwise the two look identical.
import { SettingsList, SettingValue, type SettingId, type SettingRow } from "./setting-rows";
import { useSchemaTab } from "../use-schema-tab";

export default function SettingsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null;

  const ov = meta.tableOverride;
  const rows: Partial<Record<SettingId, SettingRow>> = {
    label: { content: <SettingValue value={ov?.label || meta.label} custom={!!ov?.label} /> },
    displayColumn: {
      content: (
        <SettingValue value={ov?.displayColumn || meta.displayColumn || "none"} code custom={!!ov?.displayColumn} />
      ),
    },
    sidebar: { content: <SettingValue value={ov?.hidden ? "hidden" : "visible"} custom={!!ov?.hidden} /> },
    search: {
      content: (
        <SettingValue value={ov?.searchable === false ? "excluded" : "included"} custom={ov?.searchable === false} />
      ),
    },
    defaultSort: {
      content: (
        <SettingValue
          value={
            ov?.defaultSort
              ? `${ov.defaultSort} ${ov.defaultSortDir ?? "asc"}`
              : "last date/timestamp column, newest first"
          }
          code={!!ov?.defaultSort}
          custom={!!ov?.defaultSort}
        />
      ),
    },
    tags: {
      content: <SettingValue value={ov?.tags?.length ? ov.tags.join(", ") : "none"} custom={!!ov?.tags?.length} />,
    },
  };

  // Only for a table with no real key — otherwise Constraints already shows it.
  if (!meta.hasRealKey) {
    rows.configuredKey = {
      content: (
        <SettingValue
          value={ov?.primaryKey?.length ? ov.primaryKey.join(", ") : "none — rows can't be edited or deleted"}
          code={!!ov?.primaryKey?.length}
          custom={!!ov?.primaryKey?.length}
        />
      ),
    };
  }

  return <SettingsList rows={rows} />;
}
