import { z } from "zod";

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
  fromSchema: z.string().nullable().default(null),
  fromTable: z.string().min(1),
  toConnection: z.string().min(1),
  toSchema: z.string().nullable().default(null),
  toTable: z.string().min(1),
  pairs: z.array(pairSchema).min(1),
  constants: z.array(constantSchema).default([]),
  label: z.string().nullable().default(null),
  joinHint: z.string().nullable().default(null),
});
