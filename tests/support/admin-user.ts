import type { CreateUserInput, User } from "@/lib/auth/store";

export async function createAdmin(input: CreateUserInput): Promise<User> {
  const auth = await import("@/lib/auth/store");
  const user = await auth.createUser(input);
  await auth.addToTeam(user.id, auth.ADMIN_TEAM, "manager");
  return (await auth.getUserById(user.id))!;
}
