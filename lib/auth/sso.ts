import "server-only";
import { logger } from "@/lib/logger";
import { transaction } from "@/lib/metadata/db";
import {
  createSSOUser,
  deleteUserSessions,
  getUserById,
  getUserByEmail,
  getUserByIdentity,
  hasIdentityFrom,
  linkIdentity,
  setUserNameIfEmpty,
  syncTeams,
  teamsNamed,
  type SSOIdentity,
  type TeamAssignment,
  type User,
} from "./store";
import { parseRoleClaim } from "./sso-roles";

export class SSOError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SSOError";
  }
}

export interface SSOClaims {
  issuer: string;
  subject: string;
  email: string | undefined;
  emailVerified: boolean | undefined;
  name: string | undefined;
  roles: unknown;
}

export interface SSOSignInOptions {
  domains: string[];
}

function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

async function linkExisting(existing: User, claims: SSOClaims, identity: SSOIdentity): Promise<User> {
  if (claims.emailVerified !== true) {
    throw new SSOError("An account with your email already exists. Your identity provider must mark the email as verified to link it.");
  }
  if (await hasIdentityFrom(existing.id, identity.issuer)) {
    throw new SSOError("Your email is already linked to a different single sign-on account. Ask your admin for help.");
  }
  await linkIdentity(existing.id, identity);
  return existing;
}

async function findOrCreateUser(claims: SSOClaims, email: string): Promise<User> {
  const identity = { issuer: claims.issuer, subject: claims.subject };
  const linked = await getUserByIdentity(identity);
  if (linked) return linked;
  const existing = await getUserByEmail(email);
  if (existing) return linkExisting(existing, claims, identity);
  try {
    return await createSSOUser({ email, name: claims.name?.trim() || null, identity });
  } catch (e) {
    const raced = await getUserByIdentity(identity);
    if (raced) return raced;
    throw e;
  }
}

async function resolveRoles(email: string, claim: unknown): Promise<TeamAssignment[]> {
  const { teams: roles, invalid } = parseRoleClaim(claim);
  const teams = await teamsNamed([...roles.keys()]);
  const assignments = teams.map((t) => ({ teamId: t.id, role: roles.get(t.name)! }));
  const known = new Set(teams.map((t) => t.name));
  const unknownTeams = [...roles.keys()].filter((name) => !known.has(name));
  if (claim === undefined) {
    logger.warn({ email }, "SSO ID token has no roles claim");
    return assignments;
  }
  if (invalid.length > 0) {
    logger.warn({ email, invalid }, "SSO roles ignored: expected admin or <team>:<reader|editor|manager>");
  }
  if (unknownTeams.length > 0) {
    logger.warn({ email, unknownTeams }, "SSO roles name teams that don't exist in Lizard (names match exactly, case included)");
  }
  return assignments;
}

async function revokeAccess(user: User, removeTeams: boolean): Promise<void> {
  await transaction(async () => {
    if (removeTeams) await syncTeams(user, []);
    await deleteUserSessions(user);
  });
}

export async function signInWithSSO(claims: SSOClaims, { domains }: SSOSignInOptions): Promise<User> {
  const email = claims.email?.trim().toLowerCase();
  if (!email || !email.includes("@")) throw new SSOError("Your identity provider didn't share an email address.");
  if (claims.emailVerified === false) throw new SSOError("Your email address isn't verified with your identity provider.");
  if (domains.length > 0 && !domains.includes(emailDomain(email))) {
    throw new SSOError("Your email domain isn't allowed to sign in to Lizard.");
  }
  const assignments = await resolveRoles(email, claims.roles);
  if (assignments.length === 0) {
    const known = await getUserByIdentity({ issuer: claims.issuer, subject: claims.subject });
    if (known) await revokeAccess(known, claims.roles !== undefined);
    throw new SSOError("You don't have access to Lizard. Ask your admin to assign you a role.");
  }

  const user = await findOrCreateUser(claims, email);
  if (user.disabled) throw new SSOError("Your Lizard account is disabled. Ask your admin to re-enable it.");
  await syncTeams(user, assignments);
  if (claims.name?.trim()) await setUserNameIfEmpty(user.id, claims.name.trim());

  return (await getUserById(user.id))!;
}
