import { scryptSync, randomBytes, timingSafeEqual, randomUUID } from "node:crypto";
import { prepared, tagsColumn, tagFilterClause, setTags, listTagsInUse, TEAM_TAGS } from "@/lib/metadata/store";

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

function rowToTeamWithCounts(r: Record<string, unknown>): TeamWithCounts {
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

const SESSION_TTL_DAYS = 30;

// ---------- password hashing ----------

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const dk = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${dk.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  const dk = scryptSync(password, salt, expected.length);
  return expected.length === dk.length && timingSafeEqual(expected, dk);
}

// ---------- users ----------

function rowToUser(r: Record<string, unknown>): User {
  return {
    id: r.id as string,
    email: r.email as string,
    name: (r.name as string) || null,
    role: r.role as Role,
    disabled: !!r.disabled,
    createdAt: r.created_at as string,
  };
}

export function userCount(): number {
  return (prepared("SELECT count(*) AS n FROM users").get() as { n: number }).n;
}

export function listUsers(): User[] {
  const rows = prepared("SELECT * FROM users ORDER BY created_at").all() as Record<string, unknown>[];
  return rows.map(rowToUser);
}

export function searchUsers(q: string, limit = 20): User[] {
  const term = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = prepared(
    `SELECT * FROM users
     WHERE email LIKE ? ESCAPE '\\' OR COALESCE(name, '') LIKE ? ESCAPE '\\'
     ORDER BY email LIMIT ?`,
  ).all(term, term, limit) as Record<string, unknown>[];
  return rows.map(rowToUser);
}

export interface ListUsersPageOptions {
  q?: string;
  role?: Role;
  teamId?: string;
  teamRole?: TeamRole;
  limit: number;
  offset: number;
}

export interface UsersPage {
  rows: User[];
  total: number;
}

// Filtered, paginated listing for Settings > Users — same LIKE-escaping as
// searchUsers, plus optional role/team scoping so "editors on Pharmacy" is a
// query, not a client-side scan of every user. DISTINCT because a bare
// teamRole filter (no teamId) joins team_members without constraining which
// team, so a user with that role on two teams would otherwise repeat.
export function listUsersPage(opts: ListUsersPageOptions): UsersPage {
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
    const term = `%${opts.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    clauses.push("(u.email LIKE ? ESCAPE '\\' OR COALESCE(u.name, '') LIKE ? ESCAPE '\\')");
    params.push(term, term);
  }
  if (opts.role) {
    clauses.push("u.role = ?");
    params.push(opts.role);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = prepared(`SELECT DISTINCT u.* FROM users u ${join} ${where} ORDER BY u.created_at LIMIT ? OFFSET ?`).all(
    ...params,
    opts.limit,
    opts.offset,
  ) as Record<string, unknown>[];
  const total = (
    prepared(`SELECT COUNT(DISTINCT u.id) AS n FROM users u ${join} ${where}`).get(...params) as { n: number }
  ).n;
  return { rows: rows.map(rowToUser), total };
}

export function getUserById(id: string): User | null {
  const r = prepared("SELECT * FROM users WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? rowToUser(r) : null;
}

export function getUserByEmail(email: string): (User & { passwordHash: string }) | null {
  const r = prepared("SELECT * FROM users WHERE email = ?").get(email.toLowerCase()) as
    Record<string, unknown> | undefined;
  return r ? { ...rowToUser(r), passwordHash: r.password_hash as string } : null;
}

export function createUser(input: { email: string; password: string; name?: string | null; role: Role }): User {
  const id = randomUUID();
  prepared("INSERT INTO users (id, email, name, password_hash, role) VALUES (?, ?, ?, ?, ?)").run(
    id,
    input.email.toLowerCase(),
    input.name ?? null,
    hashPassword(input.password),
    input.role,
  );
  return getUserById(id)!;
}

export function updateUser(
  id: string,
  fields: { name?: string | null; role?: Role; disabled?: boolean; password?: string },
): User | null {
  const u = getUserById(id);
  if (!u) return null;
  if (fields.name !== undefined) prepared("UPDATE users SET name = ? WHERE id = ?").run(fields.name, id);
  if (fields.role !== undefined) prepared("UPDATE users SET role = ? WHERE id = ?").run(fields.role, id);
  if (fields.disabled !== undefined)
    prepared("UPDATE users SET disabled = ? WHERE id = ?").run(fields.disabled ? 1 : 0, id);
  if (fields.password)
    prepared("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(fields.password), id);
  return getUserById(id);
}

export function deleteUser(id: string): void {
  prepared("DELETE FROM sessions WHERE user_id = ?").run(id);
  prepared("DELETE FROM team_members WHERE user_id = ?").run(id);
  prepared("DELETE FROM users WHERE id = ?").run(id);
}

// ---------- sessions ----------

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400_000).toISOString();
  prepared("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, userId, expiresAt);
  return { token, expiresAt };
}

export function getSessionUser(token: string | undefined): User | null {
  if (!token) return null;
  const row = prepared("SELECT user_id, expires_at FROM sessions WHERE token = ?").get(token) as
    { user_id: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    deleteSession(token);
    return null;
  }
  const user = getUserById(row.user_id);
  if (!user || user.disabled) return null;
  return user;
}

export function deleteSession(token: string): void {
  prepared("DELETE FROM sessions WHERE token = ?").run(token);
}

// ---------- teams ----------

function rowToTeam(r: Record<string, unknown>): Team {
  return {
    id: r.id as string,
    name: r.name as string,
    tags: r.tags ? (JSON.parse(r.tags as string) as string[]) : [],
    createdAt: r.created_at as string,
  };
}

export function listTeams(): Team[] {
  const rows = prepared(`SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t ORDER BY t.name`).all() as Record<
    string,
    unknown
  >[];
  return rows.map(rowToTeam);
}

export function searchTeams(q: string, limit = 20): Team[] {
  const term = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = prepared(
    `SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t WHERE t.name LIKE ? ESCAPE '\\' ORDER BY t.name LIMIT ?`,
  ).all(term, limit) as Record<string, unknown>[];
  return rows.map(rowToTeam);
}

export interface ListTeamsPageOptions {
  q?: string;
  managerUserId?: string;
  tags?: string[];
  connectionId?: string;
  limit: number;
  offset: number;
}

export interface TeamsPage {
  rows: TeamWithCounts[];
  total: number;
}

// Filtered, paginated listing for Settings > Teams — managerUserId scopes to
// what one non-admin manages (mirrors listManagedTeams); omit it for the
// admin, unscoped view.
export function listTeamsPage(opts: ListTeamsPageOptions): TeamsPage {
  const clauses: string[] = [];
  const params: string[] = [];
  let join = "";
  if (opts.managerUserId) {
    join = "JOIN team_members tm ON tm.team_id = t.id AND tm.user_id = ? AND tm.role = 'manager'";
    params.push(opts.managerUserId);
  }
  if (opts.q) {
    const term = `%${opts.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    clauses.push("t.name LIKE ? ESCAPE '\\'");
    params.push(term);
  }
  // One EXISTS per tag (AND'd) — a team must carry every selected tag, same
  // shape as listConnectionsByTags.
  for (const tag of opts.tags ?? []) {
    clauses.push(tagFilterClause(TEAM_TAGS, "t"));
    params.push(tag);
  }
  if (opts.connectionId) {
    clauses.push("EXISTS (SELECT 1 FROM team_connections tc WHERE tc.team_id = t.id AND tc.connection_id = ?)");
    params.push(opts.connectionId);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = prepared(
    `SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")},${COUNT_COLUMNS} FROM teams t ${join} ${where} ORDER BY t.name LIMIT ? OFFSET ?`,
  ).all(...params, opts.limit, opts.offset) as Record<string, unknown>[];
  const total = (prepared(`SELECT COUNT(*) AS n FROM teams t ${join} ${where}`).get(...params) as { n: number }).n;
  return { rows: rows.map(rowToTeamWithCounts), total };
}

export function getTeamById(id: string): Team | null {
  const r = prepared(`SELECT t.*, ${tagsColumn(TEAM_TAGS, "t")} FROM teams t WHERE t.id = ?`).get(id) as
    Record<string, unknown> | undefined;
  return r ? rowToTeam(r) : null;
}

export function listTeamTags(): string[] {
  return listTagsInUse(TEAM_TAGS);
}

export function createTeam(input: { name: string; tags?: string[] }, creatorId: string, managerIds?: string[]): Team {
  const id = randomUUID();
  prepared("INSERT INTO teams (id, name) VALUES (?, ?)").run(id, input.name);
  setTags(TEAM_TAGS, id, input.tags ?? []);
  const managers = managerIds && managerIds.length > 0 ? managerIds : [creatorId];
  for (const uid of managers) addTeamMember(id, uid, "manager");
  return getTeamById(id)!;
}

export function updateTeam(id: string, fields: { name?: string; tags?: string[] }): Team | null {
  if (fields.name !== undefined) prepared("UPDATE teams SET name = ? WHERE id = ?").run(fields.name, id);
  if (fields.tags !== undefined) setTags(TEAM_TAGS, id, fields.tags);
  return getTeamById(id);
}

export function deleteTeam(id: string): void {
  prepared("DELETE FROM team_connections WHERE team_id = ?").run(id);
  prepared("DELETE FROM team_members WHERE team_id = ?").run(id);

  prepared("DELETE FROM dashboard_teams WHERE team_id = ?").run(id);
  prepared("DELETE FROM teams WHERE id = ?").run(id);
}

// ---------- team membership ----------

function rowToTeamMember(r: Record<string, unknown>): TeamMember {
  return { ...rowToUser(r), teamRole: r.team_role as TeamRole };
}

export function listTeamMembers(teamId: string): TeamMember[] {
  const rows = prepared(
    `SELECT u.*, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id = ? ORDER BY u.email`,
  ).all(teamId) as Record<string, unknown>[];
  return rows.map(rowToTeamMember);
}

export function listTeamMembersFor(teamIds: string[]): Map<string, TeamMember[]> {
  if (teamIds.length === 0) return new Map();
  const placeholders = teamIds.map(() => "?").join(",");
  const rows = prepared(
    `SELECT u.*, tm.team_id AS team_id, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id IN (${placeholders}) ORDER BY u.email`,
  ).all(...teamIds) as (Record<string, unknown> & { team_id: string })[];
  return new Map(
    Map.groupBy(rows, (r) => r.team_id)
      .entries()
      .map(([teamId, group]) => [teamId, group.map(rowToTeamMember)] as const),
  );
}

export function listTeamsForUser(userId: string): Team[] {
  const rows = prepared(
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ? ORDER BY t.name`,
  ).all(userId) as Record<string, unknown>[];
  return rows.map(rowToTeam);
}

export function listTeamsWithRoleForUser(userId: string): { id: string; name: string; role: TeamRole }[] {
  const rows = prepared(
    `SELECT t.id, t.name, tm.role FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? ORDER BY t.name`,
  ).all(userId) as { id: string; name: string; role: TeamRole }[];
  return rows;
}

export function listManagedTeams(userId: string): Team[] {
  const rows = prepared(
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? AND tm.role = 'manager' ORDER BY t.name`,
  ).all(userId) as Record<string, unknown>[];
  return rows.map(rowToTeam);
}

export function addTeamMember(teamId: string, userId: string, role: TeamRole = "reader"): void {
  prepared(
    "INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (team_id, user_id) DO NOTHING",
  ).run(teamId, userId, role);
}

export function removeTeamMember(teamId: string, userId: string): void {
  prepared("DELETE FROM team_members WHERE team_id = ? AND user_id = ?").run(teamId, userId);
}

export function isTeamMember(teamId: string, userId: string): boolean {
  return !!prepared("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1").get(teamId, userId);
}

export function isTeamManager(teamId: string, userId: string): boolean {
  return !!prepared("SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role = 'manager' LIMIT 1").get(
    teamId,
    userId,
  );
}

export function isTeamEditor(teamId: string, userId: string): boolean {
  return !!prepared(
    "SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND role IN ('editor', 'manager') LIMIT 1",
  ).get(teamId, userId);
}

// Guards "don't let a team go manager-less" — demoting or removing the last
// manager would leave a team only a global admin could ever staff again.
export function countTeamManagers(teamId: string): number {
  return (
    prepared("SELECT count(*) AS n FROM team_members WHERE team_id = ? AND role = 'manager'").get(teamId) as {
      n: number;
    }
  ).n;
}

export function setTeamMemberRole(teamId: string, userId: string, role: TeamRole): void {
  prepared("UPDATE team_members SET role = ? WHERE team_id = ? AND user_id = ?").run(role, teamId, userId);
}

// Lean id+role pairs for the current user's own memberships — feeds
// publicUser()'s isEditor-equivalent client-side computation, which needs
// nothing heavier than this.
export function listTeamRolesForUser(userId: string): { id: string; role: TeamRole }[] {
  const rows = prepared("SELECT team_id, role FROM team_members WHERE user_id = ?").all(userId) as {
    team_id: string;
    role: TeamRole;
  }[];
  return rows.map((r) => ({ id: r.team_id, role: r.role }));
}

// ---------- team connection grants ----------

export function listTeamGrants(teamId: string): TeamGrant[] {
  const rows = prepared(
    `SELECT tc.connection_id, tc.access, COALESCE(c.label, c.name) AS connection_name FROM team_connections tc
     LEFT JOIN connections c ON c.id = tc.connection_id WHERE tc.team_id = ?`,
  ).all(teamId) as { connection_id: string; access: Access; connection_name: string | null }[];
  return rows.map((r) => ({
    connectionId: r.connection_id,
    connectionName: r.connection_name ?? r.connection_id,
    access: r.access,
  }));
}

// Grants for many teams in one query — same N+1 reason as listTeamMembersFor.
export function listTeamGrantsFor(teamIds: string[]): Map<string, TeamGrant[]> {
  const byTeam = new Map<string, TeamGrant[]>();
  if (teamIds.length === 0) return byTeam;
  const placeholders = teamIds.map(() => "?").join(",");
  const rows = prepared(
    `SELECT tc.team_id, tc.connection_id, tc.access, COALESCE(c.label, c.name) AS connection_name FROM team_connections tc
     LEFT JOIN connections c ON c.id = tc.connection_id WHERE tc.team_id IN (${placeholders})`,
  ).all(...teamIds) as { team_id: string; connection_id: string; access: Access; connection_name: string | null }[];
  for (const r of rows) {
    const grant = {
      connectionId: r.connection_id,
      connectionName: r.connection_name ?? r.connection_id,
      access: r.access,
    };
    const bucket = byTeam.get(r.team_id);
    if (bucket) bucket.push(grant);
    else byTeam.set(r.team_id, [grant]);
  }
  return byTeam;
}

export function setTeamGrant(teamId: string, connectionId: string, access: Access | null): void {
  if (access === null) {
    prepared("DELETE FROM team_connections WHERE team_id = ? AND connection_id = ?").run(teamId, connectionId);
    return;
  }
  prepared(
    `INSERT INTO team_connections (team_id, connection_id, access) VALUES (?, ?, ?)
     ON CONFLICT (team_id, connection_id) DO UPDATE SET access = excluded.access`,
  ).run(teamId, connectionId, access);
}

export function canRead(user: User, connectionId: string): boolean {
  if (user.role === "admin") return true;
  return !!prepared(
    `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ? AND tc.connection_id = ? LIMIT 1`,
  ).get(user.id, connectionId);
}

export function canWrite(user: User, connectionId: string): boolean {
  if (user.role === "admin") return true;
  return !!prepared(
    `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ? AND tc.connection_id = ? AND tc.access = 'write'
       AND tm.role IN ('editor', 'manager') LIMIT 1`,
  ).get(user.id, connectionId);
}

export function readableConnectionIds(user: User): "all" | Set<string> {
  if (user.role === "admin") return "all";
  const rows = prepared(
    `SELECT DISTINCT tc.connection_id FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
     WHERE tm.user_id = ?`,
  ).all(user.id) as { connection_id: string }[];
  return new Set(rows.map((r) => r.connection_id));
}

export interface AuditScope {
  actorIds: string[];
  connectionIds: string[];
}

export function auditScopeFor(user: User): AuditScope | null {
  if (user.role === "admin") return null;
  const teamIds = listManagedTeams(user.id).map((t) => t.id);
  const membersByTeam = listTeamMembersFor(teamIds);
  const grantsByTeam = listTeamGrantsFor(teamIds);
  const actorIds = [...new Set([...membersByTeam.values()].flat().map((m) => m.id))];
  const connectionIds = [...new Set([...grantsByTeam.values()].flat().map((g) => g.connectionId))];
  return { actorIds, connectionIds };
}
