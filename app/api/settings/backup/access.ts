import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { readFeatureFlags } from "@/lib/flags";
import type { User } from "@/lib/auth/store";

export async function requireBackupAdmin(): Promise<User> {
  const user = await permission.admin();
  if (!readFeatureFlags().backup) throw new AuthError("Backup is not enabled", 403);
  return user;
}
