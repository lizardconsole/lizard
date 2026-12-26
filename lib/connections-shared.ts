import { z } from "zod";
import { DB_ENGINES, DEFAULT_PORTS, type ConnectionConfig, type DBEngine } from "@/lib/types";

export const connectionBaseSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-zA-Z0-9_-]+$/, "letters, digits, hyphens and underscores"),
  label: z.string().min(1).max(120).nullish(),
  engine: z.enum(DB_ENGINES as [DBEngine, ...DBEngine[]]),
  host: z.string().min(1),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  database: z.string().min(1),
  readUser: z.string().optional(),
  readPassword: z.string().optional(),
  writeUser: z.string().nullish(),
  writePassword: z.string().nullish(),
  ssl: z.boolean().optional(),
  allowedSchemas: z.array(z.string()).nullish(),
  options: z.string().nullish(),
  disabled: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  description: z.string().nullish(),
});

export const connectionPatchSchema = connectionBaseSchema.partial();

export type ConnectionPatch = z.infer<typeof connectionPatchSchema>;

export const connectionSchema = connectionBaseSchema.transform((c) => ({
  ...c,
  port: c.port ?? DEFAULT_PORTS[c.engine],
  readUser: c.readUser ?? "",
  readPassword: c.readPassword ?? "",
  ssl: c.ssl ?? false,
  readOnly: c.readOnly ?? false,
  tags: c.tags ?? [],
}));

export function allowedSchemaList(schemas: string[] | null | undefined): string[] | null {
  return schemas?.length ? schemas : null;
}

export function redact(c: ConnectionConfig) {
  return { ...c, readPassword: undefined, writePassword: undefined, hasWrite: !c.readOnly };
}
