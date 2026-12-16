import "server-only";
import { logger } from "@/lib/logger";
import { transaction } from "@/lib/metadata/transaction";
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
import { parseRoleClaim, roleClaimValues } from "./sso-roles";

export type SSOErrorDetails = Record<string, unknown>;

export class SSOError extends Error {
  details: SSOErrorDetails;
  constructor(message: string, details: SSOErrorDetails = {}) {
    super(message);
    this.name = "SSOError";
    this.details = details;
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
    throw new SSOError("An account with your email already exists. Your identity provider must mark the email as verified to link it.", {
      cause: "a local account has this email and the ID token's email_verified isn't true, so it can't be linked",
      userId: existing.id,
      emailVerified: claims.emailVerified ?? "missing",
    });
  }
  if (await hasIdentityFrom(existing.id, identity.issuer)) {
    throw new SSOError("Your email is already linked to a different single sign-on account. Ask your admin for help.", {
      cause: "this email's account is already linked to another subject from the same issuer",
      userId: existing.id,
      subject: identity.subject,
    });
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

interface ResolvedRoles {
  assignments: TeamAssignment[];
  invalid: string[];
  unknownTeams: string[];
}

async function resolveRoles(email: string, claim: unknown): Promise<ResolvedRoles> {
  const { teams: roles, invalid } = parseRoleClaim(claim);
  const teams = await teamsNamed([...roles.keys()]);
  const assignments = teams.map((t) => ({ teamId: t.id, role: roles.get(t.name)! }));
  const known = new Set(teams.map((t) => t.name));
  const unknownTeams = [...roles.keys()].filter((name) => !known.has(name));
  if (assignments.length > 0 && invalid.length > 0) {
    logger.warn({ email, invalid }, "SSO roles ignored: expected admin or <team>:<reader|editor|manager>");
  }
  if (assignments.length > 0 && unknownTeams.length > 0) {
    logger.warn({ email, unknownTeams }, "SSO roles name teams that don't exist in Lizard (names match exactly, case included)");
  }
  return { assignments, invalid, unknownTeams };
}

function noAccessCause(claim: unknown, { invalid, unknownTeams }: ResolvedRoles): string {
  if (claim === undefined) return "the ID token has no roles claim; add one to the client's token mapping";
  if (roleClaimValues(claim).length === 0) return "the roles claim is empty or not a list of strings";
  if (unknownTeams.length > 0) return "none of the teams in the roles claim exist in Lizard (names match exactly, case included)";
  if (invalid.length > 0) return "no role matched the expected format: admin or <team>:<reader|editor|manager>";
  return "no role in the claim grants access";
}

async function revokeAccess(user: User, removeTeams: boolean): Promise<void> {
  await transaction(async () => {
    if (removeTeams) await syncTeams(user, []);
    await deleteUserSessions(user);
  });
}

export async function signInWithSSO(claims: SSOClaims, { domains }: SSOSignInOptions): Promise<User> {
  const email = claims.email?.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new SSOError("Your identity provider didn't share an email address.", {
      cause: "the ID token has no usable email claim; request the email scope and map the email claim",
      email: claims.email ?? "missing",
    });
  }
  if (claims.emailVerified === false) {
    throw new SSOError("Your email address isn't verified with your identity provider.", {
      cause: "the ID token has email_verified=false",
    });
  }
  if (domains.length > 0 && !domains.includes(emailDomain(email))) {
    throw new SSOError("Your email domain isn't allowed to sign in to Lizard.", {
      cause: "the email's domain isn't in the allowed domains list",
      emailDomain: emailDomain(email),
      allowedDomains: domains,
    });
  }
  const resolved = await resolveRoles(email, claims.roles);
  if (resolved.assignments.length === 0) {
    const known = await getUserByIdentity({ issuer: claims.issuer, subject: claims.subject });
    if (known) await revokeAccess(known, claims.roles !== undefined);
    throw new SSOError("You don't have access to Lizard. Ask your admin to assign you a role.", {
      cause: noAccessCause(claims.roles, resolved),
      roles: claims.roles === undefined ? "missing" : roleClaimValues(claims.roles),
      unknownTeams: resolved.unknownTeams,
      invalidRoles: resolved.invalid,
    });
  }

  const user = await findOrCreateUser(claims, email);
  if (user.disabled) {
    throw new SSOError("Your Lizard account is disabled. Ask your admin to re-enable it.", {
      cause: "the matching Lizard user is disabled",
      userId: user.id,
    });
  }
  await syncTeams(user, resolved.assignments);
  if (claims.name?.trim()) await setUserNameIfEmpty(user.id, claims.name.trim());

  return (await getUserById(user.id))!;
}
