import { ADMIN_TEAM, addToTeam, createUser, getUserByEmail, updateUser, verifyPassword } from "@/lib/auth/store";
import { statement } from "@/lib/metadata";

export type EnvAdminOutcome = "created" | "reset" | "unchanged";

export async function ensureEnvAdmin(email: string, password: string): Promise<EnvAdminOutcome> {
  const existing = await getUserByEmail(email);
  if (!existing) {
    const user = await createUser({ email, password, name: "Admin" });
    await addToTeam(user.id, ADMIN_TEAM, "manager");
    return "created";
  }
  const passwordChanged = !verifyPassword(password, existing.passwordHash);
  if (!passwordChanged && existing.isAdmin && !existing.disabled) return "unchanged";
  if (!existing.isAdmin) await addToTeam(existing.id, ADMIN_TEAM, "manager");
  await updateUser(existing.id, { name: undefined, disabled: false, password: passwordChanged ? password : undefined });
  if (passwordChanged) await statement("DELETE FROM sessions WHERE user_id = ?").run(existing.id);
  return "reset";
}
