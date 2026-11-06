import "server-only";
import { logger } from "@/lib/logger";
import {
  countTeamsNamed,
  createSsoUser,
  getUserById,
  getUserByEmail,
  getUserByIdentity,
  hasIdentityFrom,
  linkIdentity,
  setUserNameIfEmpty,
  syncUserTeams,
  type SsoIdentity,
  type User,
} from "./store";
import { parseRoleClaim } from "./sso-roles";

export class SsoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsoError";
  }
}

export interface SsoClaims {
  issuer: string;
  subject: string;
  email: string | undefined;
  emailVerified: boolean | undefined;
  name: string | undefined;
  roles: unknown;
}

export interface SsoSignInOptions {
  domains: string[];
}

function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

async function linkExisting(existing: User, claims: SsoClaims, identity: SsoIdentity): Promise<User> {
  if (claims.emailVerified !== true) {
    throw new SsoError("An account with your email already exists. Your identity provider must mark the email as verified to link it.");
  }
  if (await hasIdentityFrom(existing.id, identity.issuer)) {
    throw new SsoError("Your email is already linked to a different single sign-on account. Ask your admin for help.");
  }
  await linkIdentity(existing.id, identity);
  return existing;
}

async function findOrCreateUser(claims: SsoClaims, email: string): Promise<User> {
  const identity = { issuer: claims.issuer, subject: claims.subject };
  const linked = await getUserByIdentity(identity);
  if (linked) return linked;
  const existing = await getUserByEmail(email);
  if (existing) return linkExisting(existing, claims, identity);
  try {
    return await createSsoUser({ email, name: claims.name?.trim() || null, identity });
  } catch (e) {
    const raced = await getUserByIdentity(identity);
    if (raced) return raced;
    throw e;
  }
}

export async function signInWithSso(claims: SsoClaims, { domains }: SsoSignInOptions): Promise<User> {
  const email = claims.email?.trim().toLowerCase();
  if (!email || !email.includes("@")) throw new SsoError("Your identity provider didn't share an email address.");
  if (claims.emailVerified === false) throw new SsoError("Your email address isn't verified with your identity provider.");
  if (domains.length > 0 && !domains.includes(emailDomain(email))) {
    throw new SsoError("Your email domain isn't allowed to sign in to Lizard.");
  }
  const roles = parseRoleClaim(claims.roles);
  if ((await countTeamsNamed([...roles.keys()])) === 0) {
    logger.warn(
      { email, rolesClaim: claims.roles === undefined ? "missing" : claims.roles, teams: [...roles.keys()] },
      "SSO sign-in refused: no role in the ID token matches a Lizard team",
    );
    throw new SsoError("You don't have access to Lizard. Ask your admin to assign you a role.");
  }

  const user = await findOrCreateUser(claims, email);
  if (user.disabled) throw new SsoError("Your Lizard account is disabled. Ask your admin to re-enable it.");

  const { unknownTeams, keptLastAdmin } = await syncUserTeams(user.id, roles);
  if (unknownTeams.length > 0) logger.warn({ email, unknownTeams }, "SSO roles reference teams that don't exist");
  if (keptLastAdmin) logger.warn({ email }, "SSO roles dropped admin for the last admin; kept admin membership");
  if (claims.name?.trim()) await setUserNameIfEmpty(user.id, claims.name.trim());

  return (await getUserById(user.id))!;
}
