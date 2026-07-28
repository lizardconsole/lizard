"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Search, Loader2 } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { NullValue } from "@/components/browse/null-value";
import { useCatalog } from "@/components/browse/use-catalog";
import { recordHref } from "@/components/browse/use-schema-param";
import type { GlobalSearchHit, GlobalSearchResult } from "@/lib/data/global-search";
import { ALL_CONNECTIONS, useConsumeRestore, useExplore, type SearchHistoryEntry } from "@/app/explore/explore-context";

// Groups preserve the hits' original (server-ranked) order — the group
// itself just appears at its first hit's position, not re-sorted.
function groupByConnection(hits: GlobalSearchHit[]): { connection: string; hits: GlobalSearchHit[] }[] {
  const groups: { connection: string; hits: GlobalSearchHit[] }[] = [];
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
  const { data: catalog } = useCatalog();
  const connections = (catalog?.connections ?? []).filter((c) => !c.error);

  // Defaults to the first connection (not "All") once the catalog loads —
  // only once, so picking "All" or another connection afterward sticks.
  const firstConnectionName = connections[0]?.connectionName;
  const [connFilter, setConnFilter] = useState<string>(ALL_CONNECTIONS);
  const defaulted = useRef(false);
  useEffect(() => {
    if (!defaulted.current && firstConnectionName) {
      setConnFilter(firstConnectionName);
      defaulted.current = true;
    }
  }, [firstConnectionName]);

  const [query, setQuery] = useState("");
  // Only a submit (Enter or the Search button) moves `query` into
  // `submitted` — the query fires off that, not every keystroke.
  const [submitted, setSubmitted] = useState("");
  const enabled = submitted.trim().length >= 2;

  useConsumeRestore(pendingRestoreSearch, consumeRestoreSearch, (entry: SearchHistoryEntry) => {
    setQuery(entry.text);
    setSubmitted(entry.text);
    setConnFilter(entry.connFilter);
  });

  const doSearch = () => {
    const q = query.trim();
    if (q.length < 2) return;
    setSubmitted(query);
    recordHistory({ type: "search", text: query, connFilter });
  };

  // Which tables are searchable doesn't depend on the query text, so it's
  // resolved once (not on every keystroke) and cached server-side under this
  // id — see app/api/explore/session/route.ts.
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [sessionLoading, setSessionLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/explore/session", { method: "POST" })
      .then((res) => res.json())
      .then((data: { sessionId: string }) => {
        if (!cancelled) setSessionId(data.sessionId);
      })
      .finally(() => {
        if (!cancelled) setSessionLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const { data, isFetching } = useQuery<GlobalSearchResult>({
    queryKey: ["global-search", submitted, sessionId],
    queryFn: async ({ signal }) => {
      const res = await fetch(
        `/api/explore?q=${encodeURIComponent(submitted)}&sessionId=${encodeURIComponent(sessionId!)}`,
        { signal },
      );
      if (!res.ok) throw new Error("Search failed");
      return res.json();
    },
    enabled: enabled && !!sessionId,
  });

  // The session always scans every readable connection — the chip filter
  // narrows the already-fetched hits client-side rather than re-scoping the
  // (expensive) server-side table resolution per connection.
  const hits = data
    ? connFilter === ALL_CONNECTIONS
      ? data.hits
      : data.hits.filter((h) => h.connection === connFilter)
    : [];

  return (
    <div>
      <Card className="mb-3">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <Chip active={connFilter === ALL_CONNECTIONS} onClick={() => setConnFilter(ALL_CONNECTIONS)}>
              All
            </Chip>
            {connections.map((c) => (
              <Chip
                key={c.connectionId}
                active={connFilter === c.connectionName}
                onClick={() => setConnFilter(c.connectionName)}
              >
                {c.connectionName}
              </Chip>
            ))}
          </div>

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
