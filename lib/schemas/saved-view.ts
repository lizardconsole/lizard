import { z } from "zod";

export const savedViewConfigSchema = z.object({
  filterSet: z.unknown().optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  search: z.string().optional(),
  columnVisibility: z.record(z.string(), z.boolean()).optional(),
  viewType: z.enum(["table", "documents", "kanban", "gallery", "calendar", "tree"]).optional(),
  groupBy: z.string().nullable().optional(),
  refreshMs: z.number().optional(),
  builtIn: z.boolean().optional(),
  hidden: z.boolean().optional(),
  maxInlineViews: z.number().int().min(1).optional(),
});

export type SavedViewConfig = z.infer<typeof savedViewConfigSchema>;
