import { createUser, getUserByEmail, updateUser, verifyPassword } from "@/lib/auth/store";
import { statement } from "./db";

export type EnvAdminOutcome = "created" | "reset" | "unchanged";

export async function ensureEnvAdmin(email: string, password: string): Promise<EnvAdminOutcome> {
  const existing = await getUserByEmail(email);
  if (!existing) {
    await createUser({ email, password, name: "Admin", role: "admin" });
    return "created";
  }
  const passwordChanged = !verifyPassword(password, existing.passwordHash);
  if (!passwordChanged && existing.role === "admin" && !existing.disabled) return "unchanged";
  await updateUser(existing.id, { name: undefined, role: "admin", disabled: false, password: passwordChanged ? password : undefined });
  if (passwordChanged) await statement("DELETE FROM sessions WHERE user_id = ?").run(existing.id);
  return "reset";
}
