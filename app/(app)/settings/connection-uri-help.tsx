"use client";

import { useState } from "react";
import { HelpCircle } from "lucide-react";
import { CONNECTION_KINDS } from "@/lib/connection-kinds";
import { fileTypeLabels } from "@/lib/file-types";
import { LAKE_FORMATS, STORAGE_FORMAT_IDS } from "@/lib/storage-formats";

export interface ConnectionUriHelpProps {
  id: string;
}

export function ConnectionUriHelp({ id }: ConnectionUriHelpProps) {
  const [open, setOpen] = useState(false);
  const panelId = `${id}-uri-help`;

  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-1 text-[12px] hover:underline"
        style={{ color: "var(--muted-foreground)" }}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <HelpCircle className="size-3.5" />
        {open ? "Hide URI help" : "URI help"}
      </button>
      {open && (
        <div
          id={panelId}
          className="mt-2 rounded-md border p-3 text-[12px] flex flex-col gap-3"
          style={{ color: "var(--muted-foreground)" }}
        >
          <div>
            <p className="font-medium text-foreground mb-1">Formats</p>
            <ul className="flex flex-col gap-1">
              {CONNECTION_KINDS.map((info) => (
                <li key={info.kind}>
                  <span className="text-foreground">{info.label}:</span> <code>{info.example}</code>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="font-medium text-foreground mb-1">Storage connections</p>
            <p>
              {STORAGE_FORMAT_IDS.map((format, i) => (
                <span key={format}>
                  {i > 0 && ", "}
                  <code>{format}://</code>
                </span>
              ))}{" "}
              connections are read-only. The host is the name of a storage from Settings → Storage, and the credentials come from that
              storage.
            </p>
          </div>
          <div>
            <p className="font-medium text-foreground mb-1">Table formats</p>
            <ul className="flex flex-col gap-1 list-disc pl-4">
              {LAKE_FORMATS.map((format) => (
                <li key={format.id}>
                  {format.label}: folders with <code>{format.lake.tableMarker}</code> become tables.
                </li>
              ))}
              <li>
                By default (<code>?layout=flat</code>) only folders directly under the path load. <code>?layout=recursive</code> also loads
                tables in subfolders into the same schema, joining folder names with <code>_</code> (<code>sales/orders</code> →{" "}
                <code>sales_orders</code>).
              </li>
              <li>
                <code>?layout=hive</code> reads folders as schemas (<code>sales/orders</code> → <code>sales.orders</code>; a{" "}
                <code>.db</code> suffix is dropped).
              </li>
            </ul>
          </div>
          <div>
            <p className="font-medium text-foreground mb-1">DuckDB files</p>
            <ul className="flex flex-col gap-1 list-disc pl-4">
              <li>
                {fileTypeLabels((t) => t.reader === "view")} files are read in place. <code>*</code> and <code>**</code> match many{" "}
                {fileTypeLabels((t) => !!t.glob)} files as one table, e.g. <code>duckdb://storage/**/*.parquet</code>.
              </li>
              <li>{fileTypeLabels((t) => t.reader === "copy")} files are copied into Lizard&apos;s cache.</li>
              <li>{fileTypeLabels((t) => t.reader === "attach")} files are opened read-only, with all their tables.</li>
              <li>
                {fileTypeLabels((t) => !!t.compressible)} files can also be <code>.gz</code> or <code>.zst</code>.
              </li>
              <li>
                <code>?header=N</code> sets the row with column names ({fileTypeLabels((t) => !!t.headerRow)}): <code>1</code> by default,{" "}
                <code>0</code> for none.
              </li>
            </ul>
          </div>
          <div>
            <p className="font-medium text-foreground mb-1">Databases</p>
            <p>
              Use the Access and SSL switches below instead of adding <code>?sslmode=require</code> or <code>?ssl=true</code> yourself.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
