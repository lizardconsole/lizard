export function dataApiUrl(args: {
  connection: string;
  table: string;
  path?: string;
  schema?: string;
  params?: Record<string, string | string[] | undefined>;
}): string {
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
