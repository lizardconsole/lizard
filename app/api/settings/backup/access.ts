import { AuthError, requireAdmin } from "@/lib/auth/session";
import { readFeatureFlags } from "@/lib/flags";
import type { User } from "@/lib/auth/store";

export async function requireBackupAdmin(): Promise<User> {
  const user = await requireAdmin();
  if (!readFeatureFlags().backup) throw new AuthError("Backup is not enabled", 403);
  return user;
}
