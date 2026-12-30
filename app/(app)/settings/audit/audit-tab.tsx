"use client";

import { range } from "@/lib/utils";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { z } from "zod";
import Link from "next/link";
import { createQuerySchema } from "@/hooks/query-schema";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { search } from "@/lib/query-string";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/pagination";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { DataSelect } from "@/components/ui/data-select";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { QueryTooltip } from "../query-tooltip";
import { UserCombobox, useUser } from "../user-combobox";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnection } from "@/components/connections/hooks";
import { DatetimeRangePicker } from "@/components/range-pickers";
import type { AuditRow } from "@/lib/metadata/audit";

interface AuditPage {
  rows: AuditRow[];
  hasMore: boolean;
  total: number;
}

interface ConnectionEntry {
  id: string;
  name: string;
}

function retentionSummary(): string {
  const parts: string[] = [];
  if (config.AUDIT_READ_RETENTION_DAYS > 0) parts.push(`queries for ${config.AUDIT_READ_RETENTION_DAYS} days`);
  if (config.AUDIT_WRITE_RETENTION_DAYS > 0) parts.push(`writes and errors for ${config.AUDIT_WRITE_RETENTION_DAYS} days`);
  if (parts.length === 0 && config.AUDIT_MAX_ROWS > 0) return `Keeps the most recent ${config.AUDIT_MAX_ROWS.toLocaleString()} entries.`;
  if (parts.length === 0) return "";
  const cap = config.AUDIT_MAX_ROWS > 0 ? `, up to ${config.AUDIT_MAX_ROWS.toLocaleString()} entries` : "";
  return `Keeps ${parts.join(" and ")}${cap}.`;
}

export function actorLabel(row: AuditRow): string {
  const actor = row.actor_email ?? row.actor;
  if (!row.app_id) return actor;
  return `${actor} via ${row.app_name ?? "a deleted app"}`;
}

function connectionEntries(row: AuditRow): ConnectionEntry[] {
  if (!row.connections || !row.connection_names) return [];
  try {
    const ids = JSON.parse(row.connections) as string[];
    const names = JSON.parse(row.connection_names) as string[];
    return ids.map((id, i) => ({ id, name: names[i] ?? id }));
  } catch {
    return [];
  }
}

interface ConnectionLinksProps {
  row: AuditRow;
}

function ConnectionLinks({ row }: ConnectionLinksProps) {
  const entries = connectionEntries(row);
  if (entries.length === 0) return null;
  return entries.map((c, i) => (
    <span key={c.id}>
      {i > 0 && ", "}
      <Link href={`/settings/connections/${c.id}`} className="hover:underline">
        {c.name}
      </Link>
    </span>
  ));
}

const ACTIONS = [
  { value: "browse", label: "browse" },
  { value: "query", label: "query" },
  { value: "query_cached", label: "query (cached)" },
  { value: "federated_query", label: "federated query" },
  { value: "mongo_query", label: "mongo query" },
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
  { value: "dashboard_created", label: "dashboard created" },
  { value: "dashboard_edited", label: "dashboard edited" },
  { value: "dashboard_deleted", label: "dashboard deleted" },
  { value: "user_created", label: "user created" },
  { value: "sso_login", label: "SSO sign-in" },
  { value: "user_role_changed", label: "user role changed" },
  { value: "app_created", label: "app created" },
  { value: "app_edited", label: "app edited" },
  { value: "app_deleted", label: "app deleted" },
  { value: "app_key_created", label: "app key created" },
  { value: "app_key_deleted", label: "app key deleted" },
];

const useAuditParams = createQuerySchema({
  actor: z.string().default(""),
  action: z.string().default(""),
  connection: z.string().default(""),
  errorsOnly: z.coerce.boolean(),
  from: z.string().default(""),
  to: z.string().default(""),
  page: z.coerce.number().default(0),
});

export function AuditTab() {
  const [{ actor, action, connection, errorsOnly, from, to, page: pageParam }, setParams] = useAuditParams();
  const page = Math.max(0, pageParam);
  const { user: actorUser } = useUser(actor || undefined);
  const { connection: connectionOption } = useConnection(connection || undefined);
  const filters = { actor, action, connection, errorsOnly, from, to };
  const filtered = !!(actor || action || connection || errorsOnly || from || to);

  function clearFilters() {
    setParams({ actor: null, action: null, connection: null, errorsOnly: null, from: null, to: null, page: null });
  }

  const filterParams = {
    actor: actor || undefined,
    action: action || undefined,
    connection: connection || undefined,
    errorsOnly: errorsOnly ? "true" : undefined,
    from: from || undefined,
    to: to || undefined,
  };

  const { data, isPending, isFetching } = useQuery<AuditPage>({
    queryKey: ["audit", page, filters],
    queryFn: async ({ signal }) => {
      const { rows: fetched, total } = await request.page<AuditRow>("/api/audit", {
        params: { page, pageSize: config.DEFAULT_PAGE_SIZE, ...filterParams },
        signal,
      });
      const hasMore = fetched.length > config.DEFAULT_PAGE_SIZE;
      return {
        rows: hasMore ? fetched.slice(0, config.DEFAULT_PAGE_SIZE) : fetched,
        hasMore,
        total: total ?? 0,
      };
    },
    placeholderData: keepPreviousData,
    refetchInterval: page === 0 ? 10_000 : false,
  });
  const rows = data?.rows;

  return (
    <div>
      <p className="text-[13px] mb-4 text-muted-foreground">
        Every query and write Lizard has executed, newest first.{" "}
        <span title="Configure with LIZARD_AUDIT_READ_RETENTION_DAYS / LIZARD_AUDIT_WRITE_RETENTION_DAYS / LIZARD_AUDIT_MAX_ROWS">
          {retentionSummary()}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <UserCombobox
          value={actorUser}
          onChange={(u) => setParams({ actor: u?.id || null, page: null })}
          placeholder="Any actor…"
          className="w-full sm:w-56"
        />
        <DataSelect
          items={ACTIONS}
          value={ACTIONS.find((a) => a.value === action) ?? null}
          onChange={(a) => setParams({ action: a?.value || null, page: null })}
          placeholder="Any action"
          clearable
          clearLabel="Any action"
          className="h-8 w-full sm:w-40 bg-card"
        />

        <ConnectionPicker
          value={connectionOption}
          onChange={(c) => setParams({ connection: c?.id || null, page: null })}
          placeholder="Any connection…"
          className="h-8 w-full sm:w-56 bg-card"
        />

        <DatetimeRangePicker
          from={from}
          to={to}
          requireBothEnds={false}
          onChange={(r) => setParams({ from: r.from || null, to: r.to || null, page: null })}
          triggerClassName="h-8 w-full sm:w-auto justify-center sm:justify-start bg-card dark:bg-card text-sm"
        />

        <label className="flex items-center gap-2 text-[13px] cursor-pointer select-none">
          <Checkbox checked={errorsOnly} onCheckedChange={(v) => setParams({ errorsOnly: v === true, page: null })} className="bg-card" />
          Errors only
        </label>

        {filtered && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        )}
        {config.features.export && (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            disabled={!data?.total}
            nativeButton={false}
            render={<a href={`/api/audit/export${search(filterParams)}`} target="_self" download />}
          >
            <Download className="size-3.5" /> Export CSV
          </Button>
        )}
        {isFetching && !isPending && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground" role="status">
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
              {isPending &&
                range(0, 8).map((i) => (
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
                  <TableCell className="text-muted-foreground">{r.created_at}</TableCell>
                  <TableCell className="max-w-56 truncate" title={actorLabel(r)}>
                    {r.actor_email ? (
                      <Link href={`/settings/users/${r.actor}`} className="hover:underline">
                        {actorLabel(r)}
                      </Link>
                    ) : (
                      actorLabel(r)
                    )}
                  </TableCell>
                  <TableCell>
                    <span className="tag">{r.action}</span>
                  </TableCell>
                  <TableCell className="code">
                    <ConnectionLinks row={r} />
                  </TableCell>
                  <TableCell className="max-w-md">{r.sql && <QueryTooltip query={r.sql} />}</TableCell>
                  <TableCell>{r.row_count ?? ""}</TableCell>
                  <TableCell className="text-muted-foreground">{r.duration_ms ?? ""}</TableCell>
                  <TableCell className="max-w-xs truncate text-destructive" title={r.error ?? ""}>
                    {r.error ? r.error.slice(0, 60) : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {rows?.length === 0 && (
          <p className="px-5 py-8 text-center text-[13px] text-muted-foreground">
            {filtered ? "No entries match these filters." : page === 0 ? "Nothing logged yet." : "No entries on this page."}
          </p>
        )}
      </Card>
      <Pagination.Simple
        page={page}
        hasMore={!!data?.hasMore}
        onChange={(p) => setParams({ page: p })}
        total={data?.total}
        pageSize={config.DEFAULT_PAGE_SIZE}
        suffix={data && `${data.total.toLocaleString()} ${filtered ? "matching entries" : "entries"}`}
        className="mt-3"
      />
    </div>
  );
}
