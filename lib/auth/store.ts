import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { tagsColumn, tagFilterClause, setTags, listTagsInUse, TEAM_TAGS } from "@/lib/metadata/store";
import { LIKE, lockKeys, placeholders, statement, transaction, type CountRow, type Row } from "@/lib/metadata/db";
import { CrudError } from "@/lib/errors";
import { v7 } from "@/lib/uuid";

export type Role = "admin" | "user";
export type Access = "read" | "write";

export interface User {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  disabled: boolean;
  createdAt: string;
}

export interface Team {
  id: string;
  name: string;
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
  role: TeamRole;
}

export interface TeamRoleRef {
  id: string;
  role: TeamRole;
}

interface TeamRoleRow {
  team_id: string;
  role: TeamRole;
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
    role: r.role as Role,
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
  const rows = await statement("SELECT * FROM users ORDER BY created_at").all();
  return rows.map(rowToUser);
}

export async function searchUsers(q: string, limit = 20): Promise<User[]> {
  const term = likeTerm(q);
  const rows = await statement(
    `SELECT * FROM users
     WHERE email ${LIKE} ? ESCAPE '\\' OR COALESCE(name, '') ${LIKE} ? ESCAPE '\\'
     ORDER BY email LIMIT ?`,
  ).all(term, term, limit);
  return rows.map(rowToUser);
}

export interface ListUsersPageOptions {
  q?: string;
  role: Role | undefined;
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
  if (opts.role) {
    clauses.push("u.role = ?");
    params.push(opts.role);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = await statement(`SELECT DISTINCT u.* FROM users u ${join} ${where} ORDER BY u.created_at LIMIT ? OFFSET ?`).all(
    ...params,
    opts.limit,
    opts.offset,
  );
  const total = (await statement(`SELECT COUNT(DISTINCT u.id) AS n FROM users u ${join} ${where}`).get<CountRow>(...params))?.n ?? 0;
  return { rows: rows.map(rowToUser), total };
}

export async function getUserById(id: string): Promise<User | null> {
  const r = await statement("SELECT * FROM users WHERE id = ?").get(id);
  return r ? rowToUser(r) : null;
}

export async function getUserByEmail(email: string): Promise<(User & { passwordHash: string }) | null> {
  const r = await statement("SELECT * FROM users WHERE email = ?").get(email.toLowerCase());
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
  role: Role;
}

export async function createUser(input: CreateUserInput): Promise<User> {
  const id = v7();
  await statement("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, ?, ?, ?)").run(
    id,
    input.email.toLowerCase(),
    input.name ?? null,
    hashPassword(input.password),
    input.role,
  );
  return (await getUserById(id))!;
}

export interface UpdateUserFields {
  name: string | null | undefined;
  role: Role | undefined;
  disabled: boolean | undefined;
  password: string | undefined;
}

async function countEnabledAdmins(): Promise<number> {
  return (await statement("SELECT count(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get<CountRow>())?.n ?? 0;
}

async function assertKeepsAdmin(user: User, fields: UpdateUserFields): Promise<void> {
  const losesAdmin = (fields.role !== undefined && fields.role !== "admin") || fields.disabled === true;
  if (!losesAdmin || user.role !== "admin" || user.disabled) return;
  if ((await countEnabledAdmins()) <= 1) throw new CrudError("Cannot demote or disable the last admin", 409);
}

export async function updateUser(id: string, fields: UpdateUserFields): Promise<User | null> {
  if (!(await getUserById(id))) return null;
  await transaction(async () => {
    await lockKeys("users:admins");
    const u = await getUserById(id);
    if (!u) return;
    await assertKeepsAdmin(u, fields);
    if (fields.name !== undefined) await statement("UPDATE users SET name = ? WHERE id = ?").run(fields.name, id);
    if (fields.role !== undefined) await statement("UPDATE users SET role = ? WHERE id = ?").run(fields.role, id);
    if (fields.disabled !== undefined) await statement("UPDATE users SET disabled = ? WHERE id = ?").run(fields.disabled ? 1 : 0, id);
    if (fields.password) await statement("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(fields.password), id);
  });
  return getUserById(id);
}

export async function deleteUser(id: string): Promise<void> {
  await transaction(async () => {
    await statement("DELETE FROM sessions WHERE user_id = ?").run(id);
    await statement("DELETE FROM team_members WHERE user_id = ?").run(id);
    await statement("DELETE FROM users WHERE id = ?").run(id);
  });
}

export async function createSession(userId: string): Promise<NewSession> {
  const token = randomBytes(32).toString("hex");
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
    tags: r.tags ? (JSON.parse(r.tags as string) as string[]) : [],
    createdAt: r.created_at as string,
  };
}

export async function listTeams(): Promise<Team[]> {
  const rows = await statement(`SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t ORDER BY t.name`).all();
  return rows.map(rowToTeam);
}

export async function searchTeams(q: string, limit = 20): Promise<Team[]> {
  const rows = await statement(
    `SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t WHERE t.name ${LIKE} ? ESCAPE '\\' ORDER BY t.name LIMIT ?`,
  ).all(likeTerm(q), limit);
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
    clauses.push(`t.name ${LIKE} ? ESCAPE '\\'`);
    params.push(likeTerm(opts.q));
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
    `SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")},${COUNT_COLUMNS} FROM teams t ${where} ORDER BY t.name LIMIT ? OFFSET ?`,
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
  tags?: string[];
}

export async function createTeam(input: CreateTeamInput, creatorId: string, managerIds?: string[]): Promise<Team> {
  const id = v7();
  await transaction(async () => {
    await statement("INSERT INTO teams (id, name) VALUES (?, ?)").run(id, input.name);
    await setTags(TEAM_TAGS, id, input.tags ?? []);
    const managers = managerIds && managerIds.length > 0 ? managerIds : [creatorId];
    for (const uid of managers) await addTeamMember(id, uid, "manager");
  });
  return (await getTeamById(id))!;
}

export interface UpdateTeamFields {
  name: string | undefined;
  tags: string[] | undefined;
}

export async function updateTeam(id: string, fields: UpdateTeamFields): Promise<Team | null> {
  await transaction(async () => {
    if (fields.name !== undefined) await statement("UPDATE teams SET name = ? WHERE id = ?").run(fields.name, id);
    if (fields.tags !== undefined) await setTags(TEAM_TAGS, id, fields.tags);
  });
  return getTeamById(id);
}

export async function deleteTeam(id: string): Promise<void> {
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
    `SELECT u.*, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id = ? ORDER BY u.email`,
  ).all(teamId);
  return rows.map(rowToTeamMember);
}

export async function listTeamMembersFor(teamIds: string[]): Promise<Map<string, TeamMember[]>> {
  if (teamIds.length === 0) return new Map();
  const rows = await statement(
    `SELECT u.*, tm.team_id AS team_id, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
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
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ? ORDER BY t.name`,
  ).all(userId);
  return rows.map(rowToTeam);
}

export function listTeamsWithRoleForUser(userId: string): Promise<TeamRoleSummary[]> {
  return statement(
    `SELECT t.id, t.name, tm.role FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? ORDER BY t.name`,
  ).all<TeamRoleSummary>(userId);
}

export async function listManagedTeams(userId: string): Promise<Team[]> {
  const rows = await statement(
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? AND tm.role = 'manager' ORDER BY t.name`,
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
  if ((await isTeamManager(teamId, userId)) && (await countTeamManagers(teamId)) <= 1) {
    throw new CrudError("This team needs at least one manager — promote someone else first", 409);
  }
}

export async function removeTeamMember(teamId: string, userId: string): Promise<void> {
  await transaction(async () => {
    await lockKeys(`team_managers:${teamId}`);
    await assertKeepsManager(teamId, userId);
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
    `SELECT tc.team_id, tc.access, t.name AS team_name FROM team_connections tc
     JOIN teams t ON t.id = tc.team_id WHERE tc.connection_id = ? ORDER BY t.name`,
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
  if (user.role === "admin") return true;
  return exists(
    `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ? AND tc.connection_id = ? LIMIT 1`,
    user.id,
    connectionId,
  );
}

export async function canWrite(user: User, connectionId: string): Promise<boolean> {
  if (user.role === "admin") return true;
  return exists(
    `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ? AND tc.connection_id = ? AND tc.access = 'write'
       AND tm.role IN ('editor', 'manager') LIMIT 1`,
    user.id,
    connectionId,
  );
}

export async function readableConnectionIds(user: User): Promise<"all" | Set<string>> {
  if (user.role === "admin") return "all";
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
  if (user.role === "admin") return null;
  const teamIds = (await listManagedTeams(user.id)).map((t) => t.id);
  const [membersByTeam, grantsByTeam] = await Promise.all([listTeamMembersFor(teamIds), listTeamGrantsFor(teamIds)]);
  const actorIds = [...new Set([...membersByTeam.values()].flat().map((m) => m.id))];
  const connectionIds = [...new Set([...grantsByTeam.values()].flat().map((g) => g.connectionId))];
  return { actorIds, connectionIds };
}
