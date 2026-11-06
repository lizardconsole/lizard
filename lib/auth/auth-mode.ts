import "server-only";
import { authSettings, passwordLoginEnabled } from "@/config/auth";
import { AuthError } from "./session";
import { canChangeOwnPassword, membershipManagedBySso as managedBySso, type SignInKind } from "./membership";

export function assertPasswordAuth(): void {
  if (!passwordLoginEnabled()) throw new AuthError("Password sign-in is disabled; accounts come from single sign-on", 404);
}

export function assertCanChangeOwnPassword(user: Pick<SignInKind, "hasPassword">): void {
  assertPasswordAuth();
  if (!canChangeOwnPassword(authSettings().mode, user)) {
    throw new AuthError("This account signs in with single sign-on and has no password", 400);
  }
}

export function membershipManagedBySso(user: Pick<SignInKind, "sso"> | null): boolean {
  return managedBySso(authSettings().mode, user);
}

export function assertMembershipEditable(user: Pick<SignInKind, "sso"> | null): void {
  if (membershipManagedBySso(user)) throw new AuthError("Team membership is managed by your identity provider", 403);
}
