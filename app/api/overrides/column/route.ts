import { z } from "zod";
import { createBody, handler } from "@/lib/handler";
import { patchColumnOverride } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";
import { widgets } from "@/lib/data/widgets";

const patchSchema = z.object({
  label: z.string().trim().max(200).nullable().optional(),
  widget: z.enum(widgets).nullable().optional(),
  hidden: z.boolean().optional(),
  hiddenInGrid: z.boolean().optional(),
  showOnCard: z.boolean().optional(),
  readonly: z.boolean().optional(),
  redacted: z.boolean().optional(),
  help: z.string().trim().max(4000).nullable().optional(),
  options: z
    .array(z.union([z.string(), z.object({ name: z.string(), label: z.string() })]))
    .nullable()
    .optional(),
});

const getBody = createBody(
  z.object({
    connectionId: z.string(),
    schema: z.string().nullable().default(null),
    table: z.string(),
    column: z.string(),
    patch: patchSchema,
  }),
);

export const PATCH = handler(getBody, async function PATCH(_req, body) {
  await permission.metadata(body.connectionId);
  const { label, ...rest } = body.patch;
  await patchColumnOverride({ ...body, patch: label === undefined ? rest : { ...rest, label: label || null } });
  return { saved: true };
});
