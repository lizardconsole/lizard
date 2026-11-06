import type { AuthMode } from "@/config/auth";

export interface SignInKind {
  sso: boolean;
  hasPassword: boolean;
}

export function membershipManagedBySSO(mode: AuthMode, user: Pick<SignInKind, "sso"> | null): boolean {
  return mode === "sso" || (mode === "hybrid" && !!user?.sso);
}

export function canChangeOwnPassword(mode: AuthMode, user: Pick<SignInKind, "hasPassword">): boolean {
  return mode !== "sso" && user.hasPassword;
}

export function canSetPasswords(mode: AuthMode): boolean {
  return mode !== "sso";
}
