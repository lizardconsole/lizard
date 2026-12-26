import type { FileQueryOptions, FileType } from "./types";
import { quote } from "@/lib/database/query";

function csvHeader({ headerRow }: FileQueryOptions): string {
  return `header=${headerRow > 0}${headerRow > 1 ? `, skip=${headerRow - 1}` : ""}`;
}

export const FILE_TYPES = [
  {
    id: "csv",
    label: "CSV",
    extensions: ["csv"],
    mime: "text/csv",
    reader: "view",
    headerRow: true,
    compressible: true,
    glob: true,
    query: (file, opts) => `read_csv(${file}, ${csvHeader(opts)})`,
  },
  {
    id: "tsv",
    label: "TSV",
    extensions: ["tsv"],
    mime: "text/tab-separated-values",
    reader: "view",
    headerRow: true,
    compressible: true,
    glob: true,
    query: (file, opts) => `read_csv(${file}, delim='\\t', ${csvHeader(opts)})`,
  },
  {
    id: "json",
    label: "JSON",
    extensions: ["json"],
    mime: "application/json",
    reader: "copy",
    compressible: true,
    query: (file) => `read_json_auto(${file})`,
  },
  {
    id: "jsonl",
    label: "JSON Lines",
    extensions: ["jsonl", "ndjson"],
    mime: "application/x-ndjson",
    reader: "view",
    compressible: true,
    glob: true,
    query: (file) => `read_json_auto(${file}, format='newline_delimited')`,
  },
  {
    id: "parquet",
    label: "Parquet",
    extensions: ["parquet"],
    mime: "application/vnd.apache.parquet",
    reader: "view",
    glob: true,
    query: (file) => `read_parquet(${file})`,
  },
  {
    id: "xlsx",
    label: "Excel",
    extensions: ["xlsx"],
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    reader: "copy",
    duckdbExtension: "excel",
    headerRow: true,
    sheets: true,
    query: (file, { headerRow, sheet }) =>
      `read_xlsx(${file}, sheet=${quote(sheet ?? "", "duckdb")}, header=${headerRow > 0}, all_varchar=true)`,
  },
  {
    id: "avro",
    label: "Avro",
    extensions: ["avro"],
    mime: "application/avro",
    reader: "copy",
    duckdbExtension: "avro",
    query: (file) => `read_avro(${file})`,
  },
  {
    id: "duckdb",
    label: "DuckDB database",
    extensions: ["duckdb"],
    reader: "attach",
  },
  {
    id: "sqlite",
    label: "SQLite database",
    extensions: ["sqlite"],
    reader: "attach",
    duckdbExtension: "sqlite",
  },
  {
    id: "spatial",
    label: "Map data",
    extensions: ["geojson", "gpkg", "shp", "kml", "fgb", "gml"],
    reader: "view",
    duckdbExtension: "spatial",
    lockFolder: true,
    query: (file) => `(SELECT * REPLACE (ST_AsText(geom) AS geom) FROM ST_Read(${file}))`,
  },
] as const satisfies readonly FileType[];
