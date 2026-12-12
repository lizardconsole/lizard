import { z } from "zod";
import { STORAGE_PROVIDERS, type StorageProvider } from "@/lib/types";

const storageOptionsSchema = z.object({
  region: z.string().trim().max(100).optional(),
  endpoint: z.string().trim().max(500).optional(),
  urlStyle: z.enum(["path", "vhost"]).optional(),
  useSsl: z.boolean().optional(),
});

const storageSecretSchema = z.object({
  keyId: z.string().trim().max(500).optional(),
  secret: z.string().max(2000).optional(),
  connectionString: z.string().max(4000).optional(),
});

export const storageInputSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-zA-Z0-9_-]+$/, "letters, digits, hyphens and underscores"),
  label: z.string().trim().max(120).optional(),
  provider: z.enum(STORAGE_PROVIDERS as [StorageProvider, ...StorageProvider[]]),
  location: z.string().trim().min(1).max(1000),
  options: storageOptionsSchema.default({}),
  secret: storageSecretSchema.default({}),
});

export const storagePatchSchema = storageInputSchema.partial();

export const storageTestSchema = storageInputSchema.extend({ id: z.string().optional() });
