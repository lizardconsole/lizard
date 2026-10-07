import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { patchColumnOverride } from "@/lib/metadata/store";
import { requireAnyTeamManager, requireConnectionAccess } from "@/lib/auth/session";
import { widgets } from "@/lib/data/widgets";

const patchSchema = z.object({
  label: z.string().trim().max(200).nullable().optional(),
  widget: z.enum(widgets).nullable().optional(),
  hidden: z.boolean().optional(),
  hiddenInGrid: z.boolean().optional(),
  showOnCard: z.boolean().optional(),
  readonly: z.boolean().optional(),
  redacted: z.boolean().optional(),
  options: z
    .array(z.union([z.string(), z.object({ name: z.string(), label: z.string() })]))
    .nullable()
    .optional(),
});

const bodySchema = z.object({
  connectionId: z.string(),
  schema: z.string(),
  table: z.string(),
  column: z.string(),
  patch: patchSchema,
});

export async function PATCH(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    await requireAnyTeamManager();
    await requireConnectionAccess(body.connectionId, "read");
    const { label, ...rest } = body.patch;
    await patchColumnOverride({ ...body, patch: label === undefined ? rest : { ...rest, label: label || null } });
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
