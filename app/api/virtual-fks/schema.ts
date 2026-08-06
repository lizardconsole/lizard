import { z } from "zod";

// Shared by POST (create) and PUT (update) — an edit can change anything a
// create could, so both validate identically.
const pairSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

const constantSchema = z.object({
  toColumn: z.string().min(1),
  side: z.enum(["source", "target"]),
  value: z.string(),
});

export const vfkSchema = z.object({
  fromConnection: z.string().min(1),
  fromSchema: z.string().min(1),
  fromTable: z.string().min(1),
  toConnection: z.string().min(1),
  toSchema: z.string().min(1),
  toTable: z.string().min(1),
  pairs: z.array(pairSchema).min(1),
  constants: z.array(constantSchema).default([]),
  label: z.string().nullable().default(null),
  joinHint: z.string().nullable().default(null),
});

export function zodMessage(e: z.ZodError): Error {
  return new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
}
