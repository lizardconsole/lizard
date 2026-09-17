import type { RawQueryParams } from "@/lib/query-string";

export interface DataApiUrlArgs {
  connection: string;
  table: string;
  path?: string;
  schema: string | undefined;
  params?: RawQueryParams;
}

export function dataApiUrl(args: DataApiUrlArgs): string {
  const qs = new URLSearchParams();
  if (args.schema) qs.set("schema", args.schema);
  for (const [key, value] of Object.entries(args.params ?? {})) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) qs.append(key, v);
    else qs.set(key, value);
  }
  const base = `/api/data/${encodeURIComponent(args.connection)}/${encodeURIComponent(args.table)}`;
  const suffix = args.path ? `/${args.path}` : "";
  const query = qs.toString();
  return `${base}${suffix}${query ? `?${query}` : ""}`;
}
