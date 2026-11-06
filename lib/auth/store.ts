import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { tagsColumn, tagFilterClause, setTags, listTagsInUse, TEAM_TAGS } from "@/lib/metadata/store";
import { LIKE, lockKeys, placeholders, statement, transaction, type CountRow, type Row } from "@/lib/metadata/db";
import { CrudError } from "@/lib/errors";
import { v7 } from "@/lib/uuid";
import { ADMIN_TEAM } from "./admin-team";
import { random } from "../random";

export type Access = "read" | "write";

export { ADMIN_TEAM };

export interface User {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  sso: boolean;
  hasPassword: boolean;
  disabled: boolean;
  createdAt: string;
}

const IS_ADMIN = `EXISTS (SELECT 1 FROM team_members adm_m JOIN teams adm_t ON adm_t.id = adm_m.team_id
  WHERE adm_t.name = '${ADMIN_TEAM}' AND adm_m.user_id = u.id) AS is_admin`;
const IS_SSO = "EXISTS (SELECT 1 FROM user_identities sso_i WHERE sso_i.user_id = u.id) AS is_sso";
const HAS_PASSWORD = "(u.password_hash <> '') AS has_password";
const USER_COLUMNS = `u.id, u.email, u.name, u.disabled, u.created_at, ${IS_ADMIN}, ${IS_SSO}, ${HAS_PASSWORD}`;

export interface Team {
  id: string;
  name: string;
  label: string;
  tags: string[];
  createdAt: string;
}

export interface TeamWithCounts extends Team {
  memberCount: number;
  grantCount: number;
}

const COUNT_COLUMNS = `
  (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS member_count,
  (SELECT COUNT(*) FROM team_connections WHERE team_id = t.id) AS grant_count`;

function rowToTeamWithCounts(r: Row): TeamWithCounts {
  return {
    ...rowToTeam(r),
    memberCount: Number(r.member_count ?? 0),
    grantCount: Number(r.grant_count ?? 0),
  };
}

export type TeamRole = "reader" | "editor" | "manager";

export interface TeamMember extends User {
  teamRole: TeamRole;
}

export interface TeamGrant {
  connectionId: string;

  connectionName: string;
  access: Access;
}

export interface ConnectionTeamGrant {
  teamId: string;
  teamName: string;
  access: Access;
}

const SESSION_TTL_DAYS = 30;

interface PasswordHashRow {
  password_hash: string;
}

interface SessionRow {
  user_id: string;
  expires_at: string;
}

interface NewSession {
  token: string;
  expiresAt: string;
}

interface TeamRoleSummary {
  id: string;
  name: string;
  label: string;
  role: TeamRole;
}

const TEAM_LABEL = "t.label";
const TEAM_ORDER = `${TEAM_LABEL}, t.name`;
const TEAM_MATCH = `(t.name ${LIKE} ? ESCAPE '\\' OR t.label ${LIKE} ? ESCAPE '\\')`;

export interface TeamRoleRef {
  id: string;
  role: TeamRole;
}

interface TeamRoleRow {
  team_id: string;
  role: TeamRole;
}

interface RoleCountRow {
  role: TeamRole;
  n: number | string;
}

interface TeamGrantRow {
  connection_id: string;
  access: Access;
  connection_name: string | null;
}

interface TeamGrantByTeamRow extends TeamGrantRow {
  team_id: string;
}

interface ConnectionTeamGrantRow {
  team_id: string;
  access: Access;
  team_name: string;
}

interface ConnectionIdRow {
  connection_id: string;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const dk = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${dk.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1] ?? "", "hex");
  const expected = Buffer.from(parts[2] ?? "", "hex");
  const dk = scryptSync(password, salt, expected.length);
  return expected.length === dk.length && timingSafeEqual(expected, dk);
}

function rowToUser(r: Row): User {
  return {
    id: r.id as string,
    email: r.email as string,
    name: (r.name as string) || null,
    isAdmin: !!r.is_admin,
    sso: !!r.is_sso,
    hasPassword: !!r.has_password,
    disabled: !!r.disabled,
    createdAt: r.created_at as string,
  };
}

function likeTerm(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

async function exists(sql: string, ...params: string[]): Promise<boolean> {
  return !!(await statement(sql).get(...params));
}

export async function userCount(): Promise<number> {
  return (await statement("SELECT count(*) AS n FROM users").get<CountRow>())?.n ?? 0;
}

export async function listUsers(): Promise<User[]> {
  const rows = await statement(`SELECT ${USER_COLUMNS} FROM users u ORDER BY u.created_at`).all();
  return rows.map(rowToUser);
}

export async function searchUsers(q: string, limit = 20): Promise<User[]> {
  const term = likeTerm(q);
  const rows = await statement(
    `SELECT ${USER_COLUMNS} FROM users u
     WHERE u.email ${LIKE} ? ESCAPE '\\' OR COALESCE(u.name, '') ${LIKE} ? ESCAPE '\\'
     ORDER BY u.email LIMIT ?`,
  ).all(term, term, limit);
  return rows.map(rowToUser);
}

export interface ListUsersPageOptions {
  q?: string;
  teamId: string | undefined;
  teamRole: TeamRole | undefined;
  limit: number;
  offset: number;
}

export interface UsersPage {
  rows: User[];
  total: number;
}

export async function listUsersPage(opts: ListUsersPageOptions): Promise<UsersPage> {
  const clauses: string[] = [];
  const params: string[] = [];
  const join = opts.teamId || opts.teamRole ? "JOIN team_members tm ON tm.user_id = u.id" : "";
  if (opts.teamId) {
    clauses.push("tm.team_id = ?");
    params.push(opts.teamId);
  }
  if (opts.teamRole) {
    clauses.push("tm.role = ?");
    params.push(opts.teamRole);
  }
  if (opts.q) {
    const term = likeTerm(opts.q);
    clauses.push(`(u.email ${LIKE} ? ESCAPE '\\' OR COALESCE(u.name, '') ${LIKE} ? ESCAPE '\\')`);
    params.push(term, term);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = await statement(`SELECT DISTINCT ${USER_COLUMNS} FROM users u ${join} ${where} ORDER BY u.created_at LIMIT ? OFFSET ?`).all(
    ...params,
    opts.limit,
    opts.offset,
  );
  const total = (await statement(`SELECT COUNT(DISTINCT u.id) AS n FROM users u ${join} ${where}`).get<CountRow>(...params))?.n ?? 0;
  return { rows: rows.map(rowToUser), total };
}

export async function getUserById(id: string): Promise<User | null> {
  const r = await statement(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`).get(id);
  return r ? rowToUser(r) : null;
}

export async function getUsersByIds(ids: string[]): Promise<User[]> {
  if (ids.length === 0) return [];
  const rows = await statement(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id IN (${placeholders(ids.length)})`).all(...ids);
  return rows.map(rowToUser);
}

export async function getUserByEmail(email: string): Promise<(User & { passwordHash: string }) | null> {
  const r = await statement(`SELECT ${USER_COLUMNS}, u.password_hash FROM users u WHERE u.email = ?`).get(email.toLowerCase());
  return r ? { ...rowToUser(r), passwordHash: r.password_hash as string } : null;
}

export async function getUserPasswordHash(id: string): Promise<string | null> {
  const r = await statement("SELECT password_hash FROM users WHERE id = ?").get<PasswordHashRow>(id);
  return r?.password_hash ?? null;
}

export interface CreateUserInput {
  email: string;
  password: string;
  name?: string | null;
}

export async function createUser(input: CreateUserInput): Promise<User> {
  const id = v7();
  await statement("INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)").run(
    id,
    input.email.toLowerCase(),
    input.name ?? null,
    hashPassword(input.password),
  );
  return (await getUserById(id))!;
}

export interface UpdateUserFields {
  name: string | null | undefined;
  disabled: boolean | undefined;
  password: string | undefined;
}

interface TeamIdRow {
  id: string;
}

export async function addToTeam(userId: string, teamName: string, role: TeamRole = "reader"): Promise<void> {
  const team = await statement("SELECT id FROM teams WHERE name = ?").get<TeamIdRow>(teamName);
  if (!team) throw new CrudError(`Team "${teamName}" not found`, 404);
  await addTeamMember(team.id, userId, role);
}

async function countEnabledAdmins(): Promise<number> {
  return (
    (
      await statement(
        `SELECT count(*) AS n FROM users u
         JOIN team_members tm ON tm.user_id = u.id JOIN teams t ON t.id = tm.team_id
         WHERE t.name = ? AND u.disabled = 0`,
      ).get<CountRow>(ADMIN_TEAM)
    )?.n ?? 0
  );
}

async function assertNotLastAdmin(userId: string, message: string): Promise<void> {
  const user = await getUserById(userId);
  if (!user?.isAdmin || user.disabled) return;
  if ((await countEnabledAdmins()) <= 1) throw new CrudError(message, 409);
}

async function assertKeepsAdmin(user: User, fields: UpdateUserFields): Promise<void> {
  if (fields.disabled !== true) return;
  await assertNotLastAdmin(user.id, "Cannot disable the last admin");
}

export async function updateUser(id: string, fields: UpdateUserFields): Promise<User | null> {
  if (!(await getUserById(id))) return null;
  await transaction(async () => {
    await lockKeys("users:admins");
    const u = await getUserById(id);
    if (!u) return;
    await assertKeepsAdmin(u, fields);
    if (fields.name !== undefined) await statement("UPDATE users SET name = ? WHERE id = ?").run(fields.name, id);
    if (fields.disabled !== undefined) await statement("UPDATE users SET disabled = ? WHERE id = ?").run(fields.disabled ? 1 : 0, id);
    if (fields.password) await statement("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(fields.password), id);
  });
  return getUserById(id);
}

export async function deleteUser(id: string): Promise<void> {
  await transaction(async () => {
    await lockKeys("users:admins");
    await assertNotLastAdmin(id, "Cannot delete the last admin");
    await statement("DELETE FROM sessions WHERE user_id = ?").run(id);
    await statement("DELETE FROM team_members WHERE user_id = ?").run(id);
    await statement("DELETE FROM users WHERE id = ?").run(id);
  });
}

export interface SsoIdentity {
  issuer: string;
  subject: string;
}

interface IdentityUserRow {
  user_id: string;
}

export async function getUserByIdentity({ issuer, subject }: SsoIdentity): Promise<User | null> {
  const row = await statement("SELECT user_id FROM user_identities WHERE issuer = ? AND subject = ?").get<IdentityUserRow>(issuer, subject);
  return row ? getUserById(row.user_id) : null;
}

export function hasIdentityFrom(userId: string, issuer: string): Promise<boolean> {
  return exists("SELECT 1 FROM user_identities WHERE user_id = ? AND issuer = ? LIMIT 1", userId, issuer);
}

export async function linkIdentity(userId: string, { issuer, subject }: SsoIdentity): Promise<void> {
  await statement("INSERT INTO user_identities (issuer, subject, user_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(
    issuer,
    subject,
    userId,
  );
}

export interface CreateSsoUserInput {
  email: string;
  name: string | null;
  identity: SsoIdentity;
}

export async function createSsoUser({ email, name, identity }: CreateSsoUserInput): Promise<User> {
  const id = v7();
  await transaction(async () => {
    await statement("INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, '')").run(id, email.toLowerCase(), name);
    await linkIdentity(id, identity);
  });
  return (await getUserById(id))!;
}

interface TeamNameRow {
  id: string;
  name: string;
}

export async function countTeamsNamed(names: string[]): Promise<number> {
  if (names.length === 0) return 0;
  const row = await statement(`SELECT count(*) AS n FROM teams WHERE lower(name) IN (${placeholders(names.length)})`).get<CountRow>(
    ...names.map((n) => n.toLowerCase()),
  );
  return Number(row?.n ?? 0);
}

export async function setUserNameIfEmpty(userId: string, name: string): Promise<void> {
  await statement("UPDATE users SET name = ? WHERE id = ? AND (name IS NULL OR name = '')").run(name, userId);
}

export interface TeamSyncResult {
  unknownTeams: string[];
  keptLastAdmin: boolean;
}

export async function syncUserTeams(userId: string, desired: Map<string, TeamRole>): Promise<TeamSyncResult> {
  return transaction(async () => {
    await lockKeys("users:admins");
    const teams = await statement("SELECT id, name FROM teams").all<TeamNameRow>();
    const byName = new Map(teams.map((t) => [t.name.toLowerCase(), t]));
    const target = new Map<string, TeamRole>();
    const unknownTeams: string[] = [];
    for (const [name, role] of desired) {
      const team = byName.get(name);
      if (team) target.set(team.id, role);
      else unknownTeams.push(name);
    }

    const adminTeam = byName.get(ADMIN_TEAM);
    let keptLastAdmin = false;
    if (adminTeam && !target.has(adminTeam.id)) {
      const user = await getUserById(userId);
      if (user?.isAdmin && !user.disabled && (await countEnabledAdmins()) <= 1) {
        target.set(adminTeam.id, "manager");
        keptLastAdmin = true;
      }
    }

    const ids = [...target.keys()];
    if (ids.length === 0) {
      await statement("DELETE FROM team_members WHERE user_id = ?").run(userId);
    } else {
      await statement(`DELETE FROM team_members WHERE user_id = ? AND team_id NOT IN (${placeholders(ids.length)})`).run(userId, ...ids);
    }
    for (const [teamId, role] of target) {
      await statement(
        "INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role",
      ).run(teamId, userId, role);
    }
    return { unknownTeams, keptLastAdmin };
  });
}

export async function createSession(userId: string): Promise<NewSession> {
  const token = random(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000).toISOString();
  await statement("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, userId, expiresAt);
  return { token, expiresAt };
}

export async function getSessionUser(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const row = await statement("SELECT user_id, expires_at FROM sessions WHERE token = ?").get<SessionRow>(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await deleteSession(token);
    return null;
  }
  const user = await getUserById(row.user_id);
  if (!user || user.disabled) return null;
  return user;
}

export async function deleteSession(token: string): Promise<void> {
  await statement("DELETE FROM sessions WHERE token = ?").run(token);
}

function rowToTeam(r: Row): Team {
  return {
    id: r.id as string,
    name: r.name as string,
    label: r.label as string,
    tags: r.tags ? (JSON.parse(r.tags as string) as string[]) : [],
    createdAt: r.created_at as string,
  };
}

export async function listTeams(): Promise<Team[]> {
  const rows = await statement(`SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t ORDER BY ${TEAM_ORDER}`).all();
  return rows.map(rowToTeam);
}

export async function searchTeams(q: string, limit = 20): Promise<Team[]> {
  const rows = await statement(
    `SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t WHERE ${TEAM_MATCH} ORDER BY ${TEAM_ORDER} LIMIT ?`,
  ).all(likeTerm(q), likeTerm(q), limit);
  return rows.map(rowToTeam);
}

export interface ListTeamsPageOptions {
  q?: string;
  managerUserId: string | undefined;
  memberUserId: string | undefined;
  tags?: string[];
  connectionId: string | undefined;
  limit: number;
  offset: number;
}

export interface TeamsPage {
  rows: TeamWithCounts[];
  total: number;
}

export async function listTeamsPage(opts: ListTeamsPageOptions): Promise<TeamsPage> {
  const clauses: string[] = [];
  const params: string[] = [];
  if (opts.managerUserId) {
    clauses.push("EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = ? AND tm.role = 'manager')");
    params.push(opts.managerUserId);
  }
  if (opts.memberUserId) {
    clauses.push("EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = ?)");
    params.push(opts.memberUserId);
  }
  if (opts.q) {
    clauses.push(TEAM_MATCH);
    params.push(likeTerm(opts.q), likeTerm(opts.q));
  }
  for (const tag of opts.tags ?? []) {
    clauses.push(tagFilterClause(TEAM_TAGS, "t"));
    params.push(tag);
  }
  if (opts.connectionId) {
    clauses.push("EXISTS (SELECT 1 FROM team_connections tc WHERE tc.team_id = t.id AND tc.connection_id = ?)");
    params.push(opts.connectionId);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = await statement(
    `SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")},${COUNT_COLUMNS} FROM teams t ${where} ORDER BY ${TEAM_ORDER} LIMIT ? OFFSET ?`,
  ).all(...params, opts.limit, opts.offset);
  const total = (await statement(`SELECT COUNT(*) AS n FROM teams t ${where}`).get<CountRow>(...params))?.n ?? 0;
  return { rows: rows.map(rowToTeamWithCounts), total };
}

export async function getTeamById(id: string): Promise<Team | null> {
  const r = await statement(`SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t WHERE t.id = ?`).get(id);
  return r ? rowToTeam(r) : null;
}

export function listTeamTags(): Promise<string[]> {
  return listTagsInUse(TEAM_TAGS);
}

export interface CreateTeamInput {
  name: string;
  label?: string | undefined;
  tags?: string[];
}

export async function createTeam(input: CreateTeamInput, creatorId: string, managerIds?: string[]): Promise<Team> {
  const id = v7();
  await transaction(async () => {
    await statement("INSERT INTO teams (id, name, label) VALUES (?, ?, ?)").run(id, input.name, input.label || input.name);
    await setTags(TEAM_TAGS, id, input.tags ?? []);
    for (const uid of managerIds ?? [creatorId]) await addTeamMember(id, uid, "manager");
  });
  return (await getTeamById(id))!;
}

export interface UpdateTeamFields {
  name: string | undefined;
  label: string | undefined;
  tags: string[] | undefined;
}

async function isAdminTeam(teamId: string): Promise<boolean> {
  return exists("SELECT 1 FROM teams WHERE id = ? AND name = ? LIMIT 1", teamId, ADMIN_TEAM);
}

export async function updateTeam(id: string, fields: UpdateTeamFields): Promise<Team | null> {
  await transaction(async () => {
    if (fields.name !== undefined && fields.name !== ADMIN_TEAM && (await isAdminTeam(id))) {
      throw new CrudError(`The "${ADMIN_TEAM}" team grants admin access and cannot be renamed`, 409);
    }
    if (fields.name !== undefined) await statement("UPDATE teams SET name = ? WHERE id = ?").run(fields.name, id);
    if (fields.label !== undefined) await statement("UPDATE teams SET label = ? WHERE id = ?").run(fields.label, id);
    if (fields.tags !== undefined) await setTags(TEAM_TAGS, id, fields.tags);
  });
  return getTeamById(id);
}

export async function deleteTeam(id: string): Promise<void> {
  if (await isAdminTeam(id)) throw new CrudError(`The "${ADMIN_TEAM}" team grants admin access and cannot be deleted`, 409);
  await transaction(async () => {
    await statement("DELETE FROM team_connections WHERE team_id = ?").run(id);
    await statement("DELETE FROM team_members WHERE team_id = ?").run(id);
    await statement("DELETE FROM dashboard_teams WHERE team_id = ?").run(id);
    await statement("DELETE FROM teams WHERE id = ?").run(id);
  });
}

function rowToTeamMember(r: Row): TeamMember {
  return { ...rowToUser(r), teamRole: r.team_role as TeamRole };
}

export async function listTeamMembers(teamId: string): Promise<TeamMember[]> {
  const rows = await statement(
    `SELECT ${USER_COLUMNS}, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id = ? ORDER BY u.email`,
  ).all(teamId);
  return rows.map(rowToTeamMember);
}

export interface ListTeamMembersPageOptions {
  teamId: string;
  q?: string;
  role: TeamRole | undefined;
  limit: number;
  offset: number;
}

export interface TeamMembersPage {
  rows: TeamMember[];
  total: number;
}

export async function listTeamMembersPage(opts: ListTeamMembersPageOptions): Promise<TeamMembersPage> {
  const clauses = ["tm.team_id = ?"];
  const params: string[] = [opts.teamId];
  if (opts.role) {
    clauses.push("tm.role = ?");
    params.push(opts.role);
  }
  if (opts.q) {
    const term = likeTerm(opts.q);
    clauses.push(`(u.email ${LIKE} ? ESCAPE '\\' OR COALESCE(u.name, '') ${LIKE} ? ESCAPE '\\')`);
    params.push(term, term);
  }
  const from = `FROM users u JOIN team_members tm ON tm.user_id = u.id WHERE ${clauses.join(" AND ")}`;
  const rows = await statement(`SELECT ${USER_COLUMNS}, tm.role AS team_role ${from} ORDER BY u.email LIMIT ? OFFSET ?`).all(
    ...params,
    opts.limit,
    opts.offset,
  );
  const total = (await statement(`SELECT COUNT(*) AS n ${from}`).get<CountRow>(...params))?.n ?? 0;
  return { rows: rows.map(rowToTeamMember), total };
}

export async function getTeamMember(teamId: string, userId: string): Promise<TeamMember | null> {
  const r = await statement(
    `SELECT ${USER_COLUMNS}, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id = ? AND tm.user_id = ?`,
  ).get(teamId, userId);
  return r ? rowToTeamMember(r) : null;
}

export async function countTeamMembersByRole(teamId: string): Promise<Record<TeamRole, number>> {
  const rows = await statement("SELECT role, COUNT(*) AS n FROM team_members WHERE team_id = ? GROUP BY role").all<RoleCountRow>(teamId);
  const counts: Record<TeamRole, number> = { manager: 0, editor: 0, reader: 0 };
  for (const r of rows) counts[r.role] = Number(r.n);
  return counts;
}

export async function listTeamMembersFor(teamIds: string[]): Promise<Map<string, TeamMember[]>> {
  if (teamIds.length === 0) return new Map();
  const rows = await statement(
    `SELECT ${USER_COLUMNS}, tm.team_id AS team_id, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id IN (${placeholders(teamIds.length)}) ORDER BY u.email`,
  ).all<Row & { team_id: string }>(...teamIds);
  return new Map(
    Map.groupBy(rows, (r) => r.team_id)
      .entries()
      .map(([teamId, group]) => [teamId, group.map(rowToTeamMember)] as const),
  );
}

export async function listTeamsForUser(userId: string): Promise<Team[]> {
  const rows = await statement(
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ? ORDER BY ${TEAM_ORDER}`,
  ).all(userId);
  return rows.map(rowToTeam);
}

export function listTeamsWithRoleForUser(userId: string): Promise<TeamRoleSummary[]> {
  return statement(
    `SELECT t.id, t.name, ${TEAM_LABEL} AS label, tm.role FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? ORDER BY ${TEAM_ORDER}`,
  ).all<TeamRoleSummary>(userId);
}

export async function listManagedTeams(userId: string): Promise<Team[]> {
  const rows = await statement(
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? AND tm.role = 'manager' ORDER BY ${TEAM_ORDER}`,
  ).all(userId);
  return rows.map(rowToTeam);
}

export async function addTeamMember(teamId: string, userId: string, role: TeamRole = "reader"): Promise<void> {
  await statement("INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (team_id, user_id) DO NOTHING").run(
    teamId,
    userId,
    role,
  );
}

async function assertKeepsManager(teamId: string, userId: string): Promise<void> {
  if (await isAdminTeam(teamId)) return;
  if ((await isTeamManager(teamId, userId)) && (await countTeamManagers(teamId)) <= 1) {
    throw new CrudError("This team needs at least one manager — promote someone else first", 409);
  }
}

export async function removeTeamMember(teamId: string, userId: string): Promise<void> {
  await transaction(async () => {
    await lockKeys(`team_managers:${teamId}`, "users:admins");
    await assertKeepsManager(teamId, userId);
    if (await isAdminTeam(teamId)) await assertNotLastAdmin(userId, "Cannot remove the last admin");
    await statement("DELETE FROM team_members WHERE team_id = ? AND user_id = ?").run(teamId, userId);
  });
}

export function isTeamMember(teamId: string, userId: string): Promise<boolean> {
  return exists("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1", teamId, userId);
}

export function isTeamManager(teamId: string, userId: string): Promise<boolean> {
  return exists("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role = 'manager' LIMIT 1", teamId, userId);
}

export function isTeamEditor(teamId: string, userId: string): Promise<boolean> {
  return exists("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role IN ('editor', 'manager') LIMIT 1", teamId, userId);
}

interface TeamMemberRoleRow {
  role: TeamRole;
}

export async function teamRoleById(teamId: string, userId: string): Promise<TeamRole | null> {
  const row = await statement("SELECT role FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1").get<TeamMemberRoleRow>(
    teamId,
    userId,
  );
  return row?.role ?? null;
}

export async function teamRoleByName(teamName: string, userId: string): Promise<TeamRole | null> {
  const row = await statement(
    "SELECT tm.role FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.name = ? AND tm.user_id = ? LIMIT 1",
  ).get<TeamMemberRoleRow>(teamName, userId);
  return row?.role ?? null;
}

export async function countTeamManagers(teamId: string): Promise<number> {
  return (await statement("SELECT count(*) AS n FROM team_members WHERE team_id = ? AND role = 'manager'").get<CountRow>(teamId))?.n ?? 0;
}

export async function setTeamMemberRole(teamId: string, userId: string, role: TeamRole): Promise<void> {
  await transaction(async () => {
    await lockKeys(`team_managers:${teamId}`);
    if (role !== "manager") await assertKeepsManager(teamId, userId);
    await statement("UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?").run(role, teamId, userId);
  });
}

export async function listTeamRolesForUser(userId: string): Promise<TeamRoleRef[]> {
  const rows = await statement("SELECT team_id, role FROM team_members WHERE user_id = ?").all<TeamRoleRow>(userId);
  return rows.map((r) => ({ id: r.team_id, role: r.role }));
}

export async function listTeamGrants(teamId: string): Promise<TeamGrant[]> {
  const rows = await statement(
    `SELECT tc.connection_id, tc.access, COALESCE(c.label, c.name) AS connection_name FROM team_connections tc
     LEFT JOIN connections c ON c.id = tc.connection_id WHERE tc.team_id = ?`,
  ).all<TeamGrantRow>(teamId);
  return rows.map((r) => ({
    connectionId: r.connection_id,
    connectionName: r.connection_name ?? r.connection_id,
    access: r.access,
  }));
}

export async function listTeamGrantsFor(teamIds: string[]): Promise<Map<string, TeamGrant[]>> {
  if (teamIds.length === 0) return new Map();
  const rows = await statement(
    `SELECT tc.team_id, tc.connection_id, tc.access, COALESCE(c.label, c.name) AS connection_name FROM team_connections tc
     LEFT JOIN connections c ON c.id = tc.connection_id WHERE tc.team_id IN (${placeholders(teamIds.length)})`,
  ).all<TeamGrantByTeamRow>(...teamIds);
  const grantsByTeam = Map.groupBy(rows, (r) => r.team_id);
  return new Map(
    grantsByTeam.entries().map(([teamId, grants]) => [
      teamId,
      grants.map((r) => ({
        connectionId: r.connection_id,
        connectionName: r.connection_name ?? r.connection_id,
        access: r.access,
      })),
    ]),
  );
}

export async function listTeamsForConnection(connectionId: string): Promise<ConnectionTeamGrant[]> {
  const rows = await statement(
    `SELECT tc.team_id, tc.access, ${TEAM_LABEL} AS team_name FROM team_connections tc
     JOIN teams t ON t.id = tc.team_id WHERE tc.connection_id = ? ORDER BY ${TEAM_ORDER}`,
  ).all<ConnectionTeamGrantRow>(connectionId);
  return rows.map((r) => ({ teamId: r.team_id, teamName: r.team_name, access: r.access }));
}

export async function setTeamGrant(teamId: string, connectionId: string, access: Access | null): Promise<void> {
  if (access === null) {
    await statement("DELETE FROM team_connections WHERE team_id = ? AND connection_id = ?").run(teamId, connectionId);
    return;
  }
  await statement(
    `INSERT INTO team_connections (team_id, connection_id, access) VALUES (?, ?, ?)
     ON CONFLICT (team_id, connection_id) DO UPDATE SET access = excluded.access`,
  ).run(teamId, connectionId, access);
}

export async function canRead(user: User, connectionId: string): Promise<boolean> {
  if (user.isAdmin) return true;
  return exists(
    `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ? AND tc.connection_id = ? LIMIT 1`,
    user.id,
    connectionId,
  );
}

export async function canWrite(user: User, connectionId: string): Promise<boolean> {
  if (user.isAdmin) return true;
  return exists(
    `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ? AND tc.connection_id = ? AND tc.access = 'write'
       AND tm.role IN ('editor', 'manager') LIMIT 1`,
    user.id,
    connectionId,
  );
}

export async function readableConnectionIds(user: User): Promise<"all" | Set<string>> {
  if (user.isAdmin) return "all";
  const rows = await statement(
    `SELECT DISTINCT tc.connection_id FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ?`,
  ).all<ConnectionIdRow>(user.id);
  return new Set(rows.map((r) => r.connection_id));
}

export interface AuditScope {
  actorIds: string[];
  connectionIds: string[];
}

export async function auditScopeFor(user: User): Promise<AuditScope | null> {
  if (user.isAdmin) return null;
  const teamIds = (await listManagedTeams(user.id)).map((t) => t.id);
  const [membersByTeam, grantsByTeam] = await Promise.all([listTeamMembersFor(teamIds), listTeamGrantsFor(teamIds)]);
  const actorIds = [...new Set([...membersByTeam.values()].flat().map((m) => m.id))];
  const connectionIds = [...new Set([...grantsByTeam.values()].flat().map((g) => g.connectionId))];
  return { actorIds, connectionIds };
}
