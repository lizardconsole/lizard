import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { formatZodError } from "@/lib/zod";
import type { BlockSpec } from "@/lib/types";

export function validatePanelSpec(spec: BlockSpec): void {
  const parsed = blockSpecSchema.safeParse(spec);
  if (!parsed.success) throw new Error(`This panel can't be saved: ${formatZodError(parsed.error)}`);
}
