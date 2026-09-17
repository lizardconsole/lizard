"use client";

import { useState } from "react";
import { RefCombobox } from "./ref-combobox";
import { ReferencePickerModal } from "./reference-picker-modal";
import type { ColumnMeta } from "./use-table-meta";

export function ReferenceInput({
  cm,
  value,
  onChange,
}: {
  cm: ColumnMeta;
  value: string;
  onChange: (v: string) => void;
}) {
  const [browsing, setBrowsing] = useState(false);
  const ref = cm.ref!;

  return (
    <>
      <RefCombobox
        target={ref}
        value={value}
        clearable={cm.col.nullable}
        className="w-full"
        onSelect={(id) => onChange(id)}
        onBrowse={() => setBrowsing(true)}
      />
      {browsing && (
        <ReferencePickerModal
          target={ref}
          title={cm.label}
          onPick={(id) => onChange(id)}
          onClose={() => setBrowsing(false)}
        />
      )}
    </>
  );
}
