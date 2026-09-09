import { z } from "zod";

export function nullable<T extends z.ZodType, F = null>(schema: T, fallback: F = null as F) {
  return schema.catch(fallback as unknown as z.output<T>) as unknown as z.ZodType<z.output<T> | F>;
}
