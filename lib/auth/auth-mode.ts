import "server-only";
import { authSettings, passwordLoginEnabled } from "@/config/auth";
import { AuthError } from "./session";
import type { User } from "./store";

export function assertPasswordAuth(): void {
  if (!passwordLoginEnabled()) throw new AuthError("Password sign-in is disabled; accounts come from single sign-on", 404);
}

export function assertPasswordUser(user: Pick<User, "sso">): void {
  assertPasswordAuth();
  if (user.sso) throw new AuthError("This account signs in with single sign-on and has no password", 400);
}

export function membershipManagedBySso(user: Pick<User, "sso"> | null): boolean {
  const { mode } = authSettings();
  return mode === "sso" || (mode === "hybrid" && !!user?.sso);
}

export function assertMembershipEditable(user: Pick<User, "sso"> | null): void {
  if (membershipManagedBySso(user)) throw new AuthError("Team membership is managed by your identity provider", 403);
}
