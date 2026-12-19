import { search, type RawQueryParams } from "@/lib/query-string";

export interface DataApiUrlArgs {
  connection: string;
  table: string;
  path?: string;
  schema: string | undefined;
  params?: RawQueryParams;
}

export function dataApiUrl(args: DataApiUrlArgs): string {
  const base = `/api/data/${encodeURIComponent(args.connection)}/${encodeURIComponent(args.table)}`;
  const suffix = args.path ? `/${args.path}` : "";
  return `${base}${suffix}${search({ schema: args.schema, ...args.params })}`;
}
