"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Search, Loader2 } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Card, CardContent } from "@/components/ui/card";
import { NullValue } from "@/components/browse/null-value";
import { recordHref } from "@/components/browse/use-schema-param";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnections, useConnection, type ConnectionOption } from "@/components/connections/use-connections";
import type { GlobalSearchHit, GlobalSearchResult } from "@/lib/data/global-search";
import { request } from "@/lib/request";
import { useConsumeRestore, useExplore, type SearchHistoryEntry } from "./explore-context";

interface ConnectionHitGroup {
  connection: string;
  hits: GlobalSearchHit[];
}

interface PendingConnection {
  name: string | null;
}

function groupByConnection(hits: GlobalSearchHit[]): ConnectionHitGroup[] {
  const groups: ConnectionHitGroup[] = [];
  for (const h of hits) {
    let g = groups.find((g) => g.connection === h.connection);
    if (!g) {
      g = { connection: h.connection, hits: [] };
      groups.push(g);
    }
    g.hits.push(h);
  }
  return groups;
}

export function SearchTab() {
  const { recordHistory, pendingRestoreSearch, consumeRestoreSearch } = useExplore();

  const [connectionOption, setConnectionOption] = useState<ConnectionOption | null>(null);
  const [pending, setPending] = useState<PendingConnection | null>({ name: null });
  const connFilter = connectionOption?.name ?? "";
  const { data: defaults } = useConnections({ enabled: pending?.name == null });
  const { connection: named } = useConnection(pending?.name ?? undefined);
  const candidates = pending?.name == null ? defaults : named ? [named] : undefined;
  useEffect(() => {
    if (!pending || !candidates?.length) return;
    setConnectionOption(candidates.find((c) => c.name === pending.name) ?? candidates[0] ?? null);
    setPending(null);
  }, [candidates, pending]);

  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const enabled = submitted.trim().length >= 2;

  useConsumeRestore(pendingRestoreSearch, consumeRestoreSearch, (entry: SearchHistoryEntry) => {
    setQuery(entry.text);
    setSubmitted(entry.text);
    setPending({ name: entry.connFilter });
  });

  const doSearch = () => {
    const q = query.trim();
    if (q.length < 2) return;
    setSubmitted(query);
    recordHistory({ type: "search", text: query, connFilter });
  };

  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [sessionLoading, setSessionLoading] = useState(true);
  useEffect(() => {
    if (!connFilter) return;
    let cancelled = false;
    setSessionId(undefined);
    setSessionLoading(true);
    request
      .post<{ sessionId?: string }>("/api/explore/session", { connection: connFilter })
      .then((data) => {
        if (!cancelled && data.sessionId) setSessionId(data.sessionId);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setSessionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [connFilter]);

  const { data, isFetching } = useQuery<GlobalSearchResult>({
    queryKey: ["global-search", submitted, connFilter, sessionId],
    queryFn: async ({ signal }) => {
      return request<GlobalSearchResult>("/api/explore", {
        params: { q: submitted, connection: connFilter, sessionId },
        signal,
      });
    },
    enabled: enabled && !!connFilter,
  });

  const hits = data?.hits ?? [];

  return (
    <div>
      <Card className="mb-3">
        <CardContent className="space-y-3">
          <ConnectionPicker
            value={connectionOption}
            onChange={(c) => c && setConnectionOption(c)}
            placeholder="Search connections…"
            clearable={false}
            className="w-72"
          />

          <InputGroup className="w-full">
            <InputGroupAddon align="inline-start">
              {isFetching || sessionLoading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Search className="size-3.5" />
              )}
            </InputGroupAddon>
            <InputGroupInput
              autoFocus
              placeholder={sessionLoading ? "Preparing search…" : "Search across tables… (Enter to search)"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") doSearch();
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                title="Search"
                aria-label="Search"
                disabled={query.trim().length < 2}
                onClick={doSearch}
              >
                <Search className="size-3.5" />
                Search
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          {!enabled && (
            <p className="px-2 py-6 text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Press Enter or click Search to look across every readable table. Tables excluded from global search in
              table customization are skipped.
            </p>
          )}
          {enabled && data && hits.length === 0 && (
            <p className="px-2 py-6 text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              No matches{data.scannedTables === 0 ? " — no readable tables to search" : ""}.
            </p>
          )}
          {groupByConnection(hits).map((group) => (
            <div key={group.connection} className="mb-2">
              <div
                className="px-2 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--muted-foreground-faint)" }}
              >
                {group.connection}
              </div>
              {group.hits.map((h, i) => (
                <Link
                  key={`${h.schema ?? ""}.${h.table}.${i}`}
                  href={recordHref({
                    connection: h.connection,
                    schema: h.schema,
                    table: h.table,
                    params: { pk: JSON.stringify(h.pk) },
                  })}
                  className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hoverable"
                >
                  {h.value ? <span className="truncate text-[13px]">{h.value}</span> : <NullValue />}
                  <span
                    className="code shrink-0 truncate max-w-48"
                    style={{ fontSize: 10.5, color: "var(--muted-foreground-faint)" }}
                    title={`${h.connection}.${h.schema ? `${h.schema}.` : ""}${h.table}.${h.matchedColumn}`}
                  >
                    {h.schema ? `${h.schema}.` : ""}
                    {h.table}.{h.matchedColumn}
                  </span>
                </Link>
              ))}
            </div>
          ))}
          {data && data.partial && (
            <p className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Search timed out before scanning all <strong>{data.scannedTables}</strong> eligible tables — results may
              be incomplete.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
