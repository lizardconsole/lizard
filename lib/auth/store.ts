// Auth data layer: users, sessions, teams. Passwords hashed with scrypt
// (node:crypto, no external deps). Sessions are opaque random tokens stored
// server-side. Connection/dashboard access flows entirely through team
// membership — see the "teams" section below.
import { scryptSync, randomBytes, timingSafeEqual, randomUUID } from "node:crypto";
import { prepared } from "@/lib/metadata/store";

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

// Two independent gates on a connection: this role decides whether a member
// can write at all (reader never can; editor/manager can), and the team's
// own per-connection Access grant is a ceiling on top of that ("write" role
// still can't write a connection the team only has "read" on). 'manager'
// additionally runs the team's own day-to-day roster/connections without a
// global admin — see requireTeamManager in lib/auth/session.ts. Creating/
// renaming/deleting the team itself stays admin-only regardless of this role.
export type TeamRole = "reader" | "editor" | "manager";

export interface TeamMember extends User {
  teamRole: TeamRole;
}

export interface TeamGrant {
  connectionId: string;
  // Denormalized in at read time (LEFT JOIN) so the grants UI never has to
  // fetch or hold the whole connection registry just to show a name — see
  // AccessGrantsEditor, which renders only a team's own (bounded) grant
  // list and adds new ones via search, not by listing every connection.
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

// Name/email search for pickers, so a deployment with thousands of users never
// ships the whole table to the client. `_` and `%` are escaped: an email is
// full of the former, and treating it as a wildcard would quietly widen the
// search.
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
  const rows = prepared("SELECT * FROM teams ORDER BY name").all() as Record<string, unknown>[];
  return rows.map(rowToTeam);
}

// Name search for pickers (e.g. assigning a user to a team from Settings >
// Users) — same reasoning as searchUsers: never ship the whole registry to
// the client just to fill one combobox.
export function searchTeams(q: string, limit = 20): Team[] {
  const term = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const rows = prepared(`SELECT * FROM teams WHERE name LIKE ? ESCAPE '\\' ORDER BY name LIMIT ?`).all(
    term,
    limit,
  ) as Record<string, unknown>[];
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
  rows: Team[];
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
    clauses.push("EXISTS (SELECT 1 FROM json_each(t.tags) WHERE value = ?)");
    params.push(tag);
  }
  if (opts.connectionId) {
    clauses.push("EXISTS (SELECT 1 FROM team_connections tc WHERE tc.team_id = t.id AND tc.connection_id = ?)");
    params.push(opts.connectionId);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = prepared(`SELECT t.* FROM teams t ${join} ${where} ORDER BY t.name LIMIT ? OFFSET ?`).all(
    ...params,
    opts.limit,
    opts.offset,
  ) as Record<string, unknown>[];
  const total = (prepared(`SELECT COUNT(*) AS n FROM teams t ${join} ${where}`).get(...params) as { n: number }).n;
  return { rows: rows.map(rowToTeam), total };
}

export function getTeamById(id: string): Team | null {
  const r = prepared("SELECT * FROM teams WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? rowToTeam(r) : null;
}

// Distinct tags in use, for a filter-chip facet — same json_each expansion
// as listConnectionTags/listDashboardTags.
export function listTeamTags(): string[] {
  const rows = prepared(`SELECT DISTINCT je.value AS tag FROM teams t, json_each(t.tags) je ORDER BY tag`).all() as {
    tag: string;
  }[];
  return rows.map((r) => r.tag);
}

export function createTeam(input: { name: string; tags?: string[] }, creatorId: string, managerIds?: string[]): Team {
  const id = randomUUID();
  prepared("INSERT INTO teams (id, name, tags) VALUES (?, ?, ?)").run(id, input.name, JSON.stringify(input.tags ?? []));
  const managers = managerIds && managerIds.length > 0 ? managerIds : [creatorId];
  for (const uid of managers) addTeamMember(id, uid, "manager");
  return getTeamById(id)!;
}

export function updateTeam(id: string, fields: { name?: string; tags?: string[] }): Team | null {
  if (fields.name !== undefined) prepared("UPDATE teams SET name = ? WHERE id = ?").run(fields.name, id);
  if (fields.tags !== undefined)
    prepared("UPDATE teams SET tags = ? WHERE id = ?").run(JSON.stringify(fields.tags), id);
  return getTeamById(id);
}

export function deleteTeam(id: string): void {
  prepared("DELETE FROM team_connections WHERE team_id = ?").run(id);
  prepared("DELETE FROM team_members WHERE team_id = ?").run(id);
  // A deleted team must never widen a dashboard's visibility as a side
  // effect — dropping its share row, not touching shared/owner_id.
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

// Members for many teams in one query — the admin Teams list embeds every
// team's members, and a query per team would be an N+1 over the whole
// registry on every page load.
export function listTeamMembersFor(teamIds: string[]): Map<string, TeamMember[]> {
  const byTeam = new Map<string, TeamMember[]>();
  if (teamIds.length === 0) return byTeam;
  const placeholders = teamIds.map(() => "?").join(",");
  const rows = prepared(
    `SELECT u.*, tm.team_id AS team_id, tm.role AS team_role FROM users u JOIN team_members tm ON tm.user_id = u.id
     WHERE tm.team_id IN (${placeholders}) ORDER BY u.email`,
  ).all(...teamIds) as (Record<string, unknown> & { team_id: string })[];
  for (const r of rows) {
    const member = rowToTeamMember(r);
    const bucket = byTeam.get(r.team_id);
    if (bucket) bucket.push(member);
    else byTeam.set(r.team_id, [member]);
  }
  return byTeam;
}

export function listTeamsForUser(userId: string): Team[] {
  const rows = prepared(
    `SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ? ORDER BY t.name`,
  ).all(userId) as Record<string, unknown>[];
  return rows.map(rowToTeam);
}

// Team name + this user's own role in it — without a team, a plain "user"
// role has no access at all, so this (not the global role) is the summary
// that actually matters on a user's row in Settings > Users.
export function listTeamsWithRoleForUser(userId: string): { id: string; name: string; role: TeamRole }[] {
  const rows = prepared(
    `SELECT t.id, t.name, tm.role FROM teams t JOIN team_members tm ON tm.team_id = t.id
     WHERE tm.user_id = ? ORDER BY t.name`,
  ).all(userId) as { id: string; name: string; role: TeamRole }[];
  return rows;
}

// Just the teams this user manages — the non-admin view of Settings > Teams
// (a plain member has nothing to configure there, only managers and admins do).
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

// editor or manager — the role tier that can write, as opposed to isTeamMember
// (any role, read-only membership) and isTeamManager (roster/grant admin).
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

// LEFT JOIN, not INNER: team_connections has no FK on connection_id, so a
// grant can in principle outlive its connection on data from before
// deleteConnection started cleaning these up — falls back to the bare id
// rather than silently dropping the (still-removable) row.
export function listTeamGrants(teamId: string): TeamGrant[] {
  const rows = prepared(
    `SELECT tc.connection_id, tc.access, c.name AS connection_name FROM team_connections tc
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
    `SELECT tc.team_id, tc.connection_id, tc.access, c.name AS connection_name FROM team_connections tc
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

// Effective permissions. Admins bypass team grants entirely. Everyone else's
// access is the union of every team they're a member of — no per-user grant
// exists anymore, access is teams-only. Read only needs membership (any
// TeamRole); write needs both the team's own Access grant AND the member's
// own role to clear editor/manager — a bare "user" has no ceiling of their
// own, only a floor of zero, so it's the team-connection Access grant and
// role that do all the work.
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
