import { createHash } from "node:crypto";
import { validate } from "uuid";
import type { AppDetail, AppKeyExpiryDays, AppKeySummary, AppRole, AppSummary, CreatedAppKey } from "@/lib/types/app";
import { authSettings } from "@/config/auth";
import { membershipManagedBySSO } from "@/lib/auth/membership";
import { getUserById, listTeamRolesForUser, readableConnectionIds, type User } from "@/lib/auth/store";
import { now } from "@/lib/date";
import { db, transaction } from "@/lib/metadata";
import { random } from "@/lib/random";
import { utcToIso } from "@/lib/timezone";
import { v7 } from "@/lib/uuid";

const DAY = 86_400_000;
const LAST_USED_INTERVAL = 60_000;
const EXPIRED_KEY_RETENTION = 7 * DAY;
const SSO_SIGN_IN_MAX_AGE = 30 * DAY;

export interface AppCredentials {
  appId: string;
  secret: string;
}

export interface AppInput {
  name: string;
  role: AppRole;
  connections: string[];
}

function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function parseAppCredentials(authorization: string | null): AppCredentials | null {
  if (!authorization) return null;
  const [scheme, encoded] = authorization.split(" ");
  if (scheme?.toLowerCase() !== "basic" || !encoded) return null;
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator === -1) return null;
  const appId = decoded.slice(0, separator);
  if (!validate(appId)) return null;
  return { appId, secret: decoded.slice(separator + 1) };
}

function hasRecentSignIn(owner: User): boolean {
  if (!membershipManagedBySSO(authSettings().mode, owner)) return true;
  return Date.parse(owner.lastSignInAt ?? utcToIso(owner.createdAt)) > Date.now() - SSO_SIGN_IN_MAX_AGE;
}

async function effectiveRole(role: AppRole, ownerId: string): Promise<AppRole> {
  if (role === "reader") return role;
  const owner = await getUserById(ownerId);
  if (owner?.isAdmin) return role;
  const holdsRole = (await listTeamRolesForUser(ownerId)).some((t) => t.role !== "reader");
  return holdsRole ? role : "reader";
}

export async function getAppUser({ appId, secret }: AppCredentials): Promise<User | null> {
  const row = await db()
    .selectFrom("app_keys")
    .innerJoin("apps", "apps.id", "app_keys.app_id")
    .select(["app_keys.id as key_id", "app_keys.expires_at", "app_keys.last_used_at", "apps.name", "apps.user_id", "apps.role"])
    .where("app_keys.key_hash", "=", hashSecret(secret))
    .where("app_keys.app_id", "=", appId)
    .executeTakeFirst();
  if (!row || Date.parse(row.expires_at) <= Date.now()) return null;

  const owner = await getUserById(row.user_id);
  if (!owner || owner.disabled || !hasRecentSignIn(owner)) return null;

  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > LAST_USED_INTERVAL) {
    await db().updateTable("app_keys").set({ last_used_at: now() }).where("id", "=", row.key_id).execute();
  }

  const selected = await appConnectionIds(appId);
  const readable = await readableConnectionIds(owner);
  const connections = readable === "all" ? selected : selected.filter((id) => readable.has(id));
  return {
    ...owner,
    isAdmin: false,
    app: { id: appId, name: row.name, role: row.role, connections, ownerIsAdmin: owner.isAdmin },
  };
}

async function appConnectionIds(appId: string): Promise<string[]> {
  const rows = await db().selectFrom("app_connections").select("connection_id").where("app_id", "=", appId).execute();
  return rows.map((r) => r.connection_id);
}

async function purgeExpiredKeys(): Promise<void> {
  const cutoff = new Date(Date.now() - EXPIRED_KEY_RETENTION).toISOString();
  await db().deleteFrom("app_keys").where("expires_at", "<", cutoff).execute();
}

export interface AppFilters {
  ownerId?: string | undefined;
}

export async function listAppsFor(user: User, { ownerId }: AppFilters = {}): Promise<AppSummary[]> {
  const rows = await db()
    .selectFrom("apps")
    .innerJoin("users", "users.id", "apps.user_id")
    .select(["apps.id", "apps.name", "apps.user_id", "apps.role", "apps.created_at", "users.name as owner_name", "users.email"])
    .select((eb) => [
      eb
        .selectFrom("app_connections")
        .select((sub) => sub.fn.countAll().as("n"))
        .whereRef("app_connections.app_id", "=", "apps.id")
        .as("connection_count"),
      eb
        .selectFrom("app_keys")
        .select((sub) => sub.fn.countAll().as("n"))
        .whereRef("app_keys.app_id", "=", "apps.id")
        .where("app_keys.expires_at", ">", now())
        .as("key_count"),
    ])
    .$if(!user.isAdmin, (qb) => qb.where("apps.user_id", "=", user.id))
    .$if(!!ownerId, (qb) => qb.where("apps.user_id", "=", ownerId!))
    .orderBy("apps.name")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    owner: { id: r.user_id, name: r.owner_name || r.email },
    connectionCount: Number(r.connection_count ?? 0),
    keyCount: Number(r.key_count ?? 0),
    createdAt: utcToIso(r.created_at),
  }));
}

export async function getApp(id: string): Promise<AppDetail | null> {
  await purgeExpiredKeys();
  const app = await db()
    .selectFrom("apps")
    .innerJoin("users", "users.id", "apps.user_id")
    .select(["apps.id", "apps.name", "apps.user_id", "apps.role", "apps.created_at", "users.name as owner_name", "users.email"])
    .where("apps.id", "=", id)
    .executeTakeFirst();
  if (!app) return null;
  const keys = await db()
    .selectFrom("app_keys")
    .select(["id", "name", "key_hint", "expires_at", "last_used_at", "created_at"])
    .where("app_id", "=", id)
    .orderBy("created_at", "desc")
    .execute();
  return {
    id: app.id,
    name: app.name,
    role: app.role,
    effectiveRole: await effectiveRole(app.role, app.user_id),
    owner: { id: app.user_id, name: app.owner_name || app.email },
    connections: await appConnectionIds(id),
    createdAt: utcToIso(app.created_at),
    keys: keys.map((k) => ({
      id: k.id,
      name: k.name,
      hint: k.key_hint,
      expiresAt: k.expires_at,
      lastUsedAt: k.last_used_at,
      createdAt: utcToIso(k.created_at),
    })),
  };
}

async function setAppConnections(appId: string, connections: string[]): Promise<void> {
  await db().deleteFrom("app_connections").where("app_id", "=", appId).execute();
  if (connections.length === 0) return;
  await db()
    .insertInto("app_connections")
    .values([...new Set(connections)].map((id) => ({ app_id: appId, connection_id: id })))
    .execute();
}

export async function createApp(userId: string, input: AppInput): Promise<string> {
  const id = v7();
  await transaction(async () => {
    await db().insertInto("apps").values({ id, name: input.name, user_id: userId, role: input.role }).execute();
    await setAppConnections(id, input.connections);
  });
  return id;
}

export async function updateApp(id: string, input: AppInput): Promise<void> {
  await transaction(async () => {
    await db().updateTable("apps").set({ name: input.name, role: input.role }).where("id", "=", id).execute();
    await setAppConnections(id, input.connections);
  });
}

export async function deleteApp(id: string): Promise<void> {
  await db().deleteFrom("apps").where("id", "=", id).execute();
}

export async function createAppKey(appId: string, name: string, days: AppKeyExpiryDays): Promise<CreatedAppKey> {
  const secret = random(36);
  const now = Date.now();
  const key: AppKeySummary = {
    id: v7(),
    name,
    hint: secret.slice(-4),
    expiresAt: new Date(now + days * DAY).toISOString(),
    lastUsedAt: null,
    createdAt: new Date(now).toISOString(),
  };
  await db()
    .insertInto("app_keys")
    .values({ id: key.id, app_id: appId, name, key_hash: hashSecret(secret), key_hint: key.hint, expires_at: key.expiresAt })
    .execute();
  return { key, secret };
}

export async function deleteAppKey(appId: string, keyId: string): Promise<void> {
  await db().deleteFrom("app_keys").where("id", "=", keyId).where("app_id", "=", appId).execute();
}
