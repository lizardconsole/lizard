"use client";

import { request } from "@/lib/api-client";
// Admin-only audit trail (the API is requireAdmin) — lives as a Settings tab
// rather than global nav so non-admins don't see a dead link.
import { useEffect, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { DataSelect } from "@/components/ui/data-select";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { UserCombobox, type UserOption } from "@/app/(app)/settings/user-combobox";
import { ConnectionPicker, type ConnectionOption } from "@/components/connections/connection-picker";
import { DateRangeField } from "@/components/charts/variable-controls";
import type { AuditRow } from "@/lib/types";

interface AuditResponse {
  rows: AuditRow[];
  // No exact total: counting the whole log on every refresh of this tab cost a
  // full table scan (see app/api/audit/route.ts).
  hasMore: boolean;
  retention: { readDays: number; writeDays: number; maxRows: number };
}

// What the log doesn't keep, in the reader's terms. 0 means "no age limit" for
// that tier — the row cap is then the only thing evicting entries.
function retentionSummary(r: AuditResponse["retention"] | undefined): string {
  if (!r) return "";
  const parts: string[] = [];
  if (r.readDays > 0) parts.push(`queries for ${r.readDays} days`);
  if (r.writeDays > 0) parts.push(`writes and errors for ${r.writeDays} days`);
  if (parts.length === 0 && r.maxRows > 0) return `Keeps the most recent ${r.maxRows.toLocaleString()} entries.`;
  if (parts.length === 0) return "";
  const cap = r.maxRows > 0 ? `, up to ${r.maxRows.toLocaleString()} entries` : "";
  return `Keeps ${parts.join(" and ")}${cap}.`;
}

const PAGE_SIZE = 50;

// The email is joined on server-side (see listAudit). It's null once that
// account is deleted, and then the raw id is shown rather than "unknown" — an
// audit entry has to keep saying *something* about who acted. "system" has no
// user behind it and passes through as itself.
function actorLabel(row: AuditRow): string {
  return row.actor_email ?? row.actor;
}

// `connections` stores ids, for the same reason `actor` does: a connection can
// be renamed, and an entry has to keep pointing at the connection it touched.
// The names are resolved in the query that fetched the row (json_each joined
// against the registry — see listAudit), so there is nothing to look up here;
// an id whose connection is gone comes back as the id itself.
function connectionLabels(raw: string | null): string {
  if (!raw) return "";
  try {
    return (JSON.parse(raw) as string[]).join(", ");
  } catch {
    return raw;
  }
}

// The fixed vocabulary logAudit writes (lib/execute.ts and the CRUD services) —
// a select, not free text, since a typo would silently return nothing. Grouped
// so the reads/writes split the retention policy uses is visible here too.
const ACTIONS = [
  { value: "query", label: "query" },
  { value: "query_cached", label: "query (cached)" },
  { value: "federated_query", label: "federated query" },
  { value: "create", label: "create" },
  { value: "update", label: "update" },
  { value: "delete", label: "delete" },
  { value: "import", label: "import" },
  { value: "team_created", label: "team created" },
  { value: "team_deleted", label: "team deleted" },
  { value: "team_member_added", label: "team member added" },
  { value: "team_member_removed", label: "team member removed" },
  { value: "team_member_role_changed", label: "team member role changed" },
  { value: "team_grant_changed", label: "team grant changed" },
  { value: "user_role_changed", label: "user role changed" },
];

export function AuditTab() {
  const [page, setPage] = useState(0);
  const [actorUser, setActorUser] = useState<UserOption | null>(null);
  const actor = actorUser?.id ?? null;
  const [action, setAction] = useState<string | null>(null);
  const [connectionOption, setConnectionOption] = useState<ConnectionOption | null>(null);
  const connection = connectionOption?.id ?? null;
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  // The column stores a user id, so the filter is an exact match on it — the
  // picker hands over the id directly rather than resolving anything by name.
  const filters = { actor, action, connection, errorsOnly, from, to };
  const filtered = !!(actor || action || connection || errorsOnly || from || to);

  // Page 3 of the old filter is meaningless under a new one, and would show an
  // empty table rather than the matches sitting on page 0.
  useEffect(() => {
    setPage(0);
  }, [actor, action, connection, errorsOnly, from, to]);

  const { data, isPending, isFetching } = useQuery<AuditResponse>({
    queryKey: ["audit", page, filters],
    queryFn: ({ signal }) =>
      request<AuditResponse>("/api/audit", {
        params: {
          page,
          pageSize: PAGE_SIZE,
          actor: actor || undefined,
          action: action || undefined,
          connection: connection || undefined,
          errorsOnly: errorsOnly ? "true" : undefined,
          from: from || undefined,
          to: to || undefined,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
    // Auto-refresh only makes sense on the newest page — refetching page 3
    // every 10s would shift rows underneath the reader as new entries land.
    refetchInterval: page === 0 ? 10_000 : false,
  });
  const rows = data?.rows;

  function clearFilters() {
    setActorUser(null);
    setAction(null);
    setConnectionOption(null);
    setErrorsOnly(false);
    setFrom("");
    setTo("");
  }

  return (
    <div>
      <p className="text-[13px] mb-4" style={{ color: "var(--muted-foreground)" }}>
        Every query and write Lizard has executed, newest first.{" "}
        {/* Someone reading an audit log needs to know what it doesn't contain —
            "no entries before X" must not be mistaken for "nothing happened". */}
        <span title="Configure with LIZARD_AUDIT_READ_RETENTION_DAYS / LIZARD_AUDIT_WRITE_RETENTION_DAYS / LIZARD_AUDIT_MAX_ROWS">
          {retentionSummary(data?.retention)}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <UserCombobox value={actorUser} onChange={setActorUser} placeholder="Any actor…" className="w-56" />
        <DataSelect
          items={ACTIONS}
          value={ACTIONS.find((a) => a.value === action) ?? null}
          onChange={(a) => setAction(a?.value ?? null)}
          placeholder="Any action"
          clearable
          clearLabel="Any action"
          size="sm"
          className="w-40 bg-card"
        />

        <ConnectionPicker
          value={connectionOption}
          onChange={setConnectionOption}
          placeholder="Any connection…"
          className="w-56 bg-card"
        />

        <DateRangeField
          from={from}
          to={to}
          includeTime
          onChange={(r) => {
            setFrom(r.from);
            setTo(r.to);
          }}
          triggerClassName="bg-card dark:bg-card h-8 rounded-lg border-input dark:border-input text-sm"
        />

        <label className="flex items-center gap-2 text-[13px] cursor-pointer select-none">
          <Checkbox checked={errorsOnly} onCheckedChange={(v) => setErrorsOnly(v === true)} className="bg-card" />
          Errors only
        </label>

        {filtered && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        )}

        {/* A refetch keeps the previous page on screen (keepPreviousData), so
          without this the table just sits there looking stale while a filter
          change is in flight. Not shown for the 10s background poll, which
          nobody asked for and shouldn't twitch the UI. */}
        {isFetching && !isPending && (
          <span
            className="inline-flex items-center gap-1.5 text-[13px]"
            style={{ color: "var(--muted-foreground)" }}
            role="status"
          >
            <Loader2 className="size-3.5 animate-spin" />
            Loading…
          </span>
        )}
      </div>

      <Card className="p-0 gap-0 w-full">
        <div className="overflow-x-auto scrollbar-thin">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Connections</TableHead>
                <TableHead>SQL</TableHead>
                <TableHead>Rows</TableHead>
                <TableHead>ms</TableHead>
                <TableHead>Error</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {/* First load has nothing to keep on screen, so the table renders
                its own shape rather than collapsing to an empty card. */}
              {isPending &&
                Array.from({ length: 8 }, (_, i) => (
                  <TableRow key={`skeleton-${i}`} aria-hidden>
                    <TableCell>
                      <Skeleton className="h-4 w-32" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-28" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-5 w-16 rounded-4xl" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-20" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-64" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-8" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-8" />
                    </TableCell>
                    <TableCell>
                      <Skeleton className="h-4 w-12" />
                    </TableCell>
                  </TableRow>
                ))}
              {rows?.map((r) => (
                <TableRow key={r.id}>
                  <TableCell style={{ color: "var(--muted-foreground)" }}>{r.created_at}</TableCell>
                  <TableCell className="max-w-56 truncate" title={actorLabel(r)}>
                    {actorLabel(r)}
                  </TableCell>
                  <TableCell>
                    <span className="tag">{r.action}</span>
                  </TableCell>
                  <TableCell className="code">{connectionLabels(r.connection_names)}</TableCell>
                  <TableCell className="code max-w-md truncate" title={r.sql ?? ""}>
                    {r.sql}
                  </TableCell>
                  <TableCell>{r.row_count ?? ""}</TableCell>
                  <TableCell style={{ color: "var(--muted-foreground)" }}>{r.duration_ms ?? ""}</TableCell>
                  <TableCell
                    className="max-w-xs truncate"
                    style={{ color: "var(--destructive)" }}
                    title={r.error ?? ""}
                  >
                    {r.error ? r.error.slice(0, 60) : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {rows?.length === 0 && (
          <p className="px-5 py-8 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            {/* "No matches" and "nothing happened" mean very different things in
                an audit log — never let a filter make the log look empty. */}
            {filtered
              ? "No entries match these filters."
              : page === 0
                ? "Nothing logged yet."
                : "No entries on this page."}
          </p>
        )}
      </Card>
      <div className="flex items-center gap-3 mt-3 text-[13px]" style={{ color: "var(--muted-foreground)" }}>
        <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
          ← Prev
        </Button>
        <span>Page {page + 1}</span>
        <Button variant="secondary" size="sm" disabled={!data?.hasMore} onClick={() => setPage((p) => p + 1)}>
          Next →
        </Button>
      </div>
    </div>
  );
}
