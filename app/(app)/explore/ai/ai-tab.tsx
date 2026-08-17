"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { AiQueryEvent, AiQueryPlan, BlockSpec } from "@/lib/types";
import { TurnView, type Turn } from "@/app/(app)/explore/ai/turn-view";
import { INITIAL_TRACE, appendTraceStep, traceLabelFor } from "@/components/ai/agent-trace";
import { streamAiEvents, isAbortError } from "@/components/ai/ai-stream";
import { SaveDashboardDialog } from "@/app/(app)/explore/save-dashboard-dialog";
import { suggestCharts } from "@/lib/charts/suggest";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { useConnections, useConnection } from "@/components/connections/use-connections";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSignal } from "@/hooks/use-signal";
import { request } from "@/lib/api-client";

// Example AI prompts shown as clickable chips on the empty state — spans the
// range of what the planner can do: single-table lookups, aggregation,
// trends, top-N, and cross-connection (federated) joins.
const EXAMPLE_QUESTIONS = [
  "how many customers per country?",
  "revenue by month this year",
  "top 10 customers by order count with their emails",
  "average order value last 30 days",
  "which products have never been ordered?",
  "monthly active users trend for the last 6 months",
  "orders that failed payment in the last week",
  "top 5 countries by total revenue",
  "customers who signed up but never placed an order",
  "daily order count for the last 14 days",
];

// Pinned dashboards shown in Explore's History drawer — a shortcut, not the
// library, so it stays short.
const SAVED_DASHBOARDS_IN_DRAWER = 8;

// Same per-connection localStorage-key convention as components/sidebar.tsx's
// loadedSchemasKey — client-only preference, no server-side concept of it.
function autoDetectRelationsKey(connection: string): string {
  return `lizard.ai.autoDetectRelations.${connection}`;
}

// Applies one SSE event (AiQueryEvent, shared verbatim with the server —
// see lib/types/ai.ts) onto the turn it belongs to.
function applyEvent(t: Turn, event: AiQueryEvent): Turn {
  const label = traceLabelFor(event);
  if (label) return { ...t, trace: appendTraceStep(t.trace, label) };
  switch (event.type) {
    case "plan":
      return { ...t, plan: event.plan };
    case "result":
      return { ...t, result: event.result, error: undefined };
    case "error":
      return { ...t, error: event.message };
    case "done":
      return { ...t, running: false };
    default:
      return t;
  }
}

interface AiTabProps {
  // Route-driven saved-query replay (/explore/ai/[savedQueryId]) — fetching
  // by id (rather than trusting anything passed through client state) is
  // what makes this survive a reload/bookmark/back-navigation.
  savedQueryId?: string;
}

export function AiTab({ savedQueryId }: AiTabProps) {
  const qc = useQueryClient();
  const [question, setQuestion] = useState("");
  const [scope, setScope] = useState<string[]>([]);
  // Off by default: normally a join needs a real FK or a declared virtual
  // FK. On, the model may also infer a join within a SINGLE connection from
  // column-naming convention when neither exists — never across
  // connections, where there's no way to verify a guessed relation (see
  // prompts/query.ts's joinRule doc comment for the full reasoning).
  const [autoDetectRelations, setAutoDetectRelations] = useState(false);
  // One question, one answer on screen at a time — asking a new question
  // replaces it rather than stacking a growing transcript. Past questions
  // live in Explore's shared History/Saved drawer, not here.
  const [turn, setTurn] = useState<Turn | null>(null);
  const [busy, setBusy] = useState(false);
  // Shared by ask() and rerun() — only one of them is ever meaningfully in
  // flight at a time for a given turn, so one Stop affordance (the input
  // bar while asking, SqlPreview's Run button while rerunning) always maps
  // to "the thing currently running." Also aborts on unmount, so navigating
  // away mid-question doesn't leave the plan/execute pipeline running for a
  // result nobody's waiting on anymore.
  const [signal, stop] = useSignal();

  // The "guess relations" switch below only applies to exactly one selected
  // connection — this is that connection, or null for a multi-connection scope.
  const singleConnection = scope.length === 1 ? scope[0] : null;

  // A scope is required, so seed it with one connection rather than leaving
  // the box unusable until something is picked. The shared list, not a
  // one-row fetch of its own — that had its own query key and so paid a round
  // trip for a page the layout had already hydrated.
  const { data: firstConnection } = useConnections();
  const didDefaultScope = useRef(false);
  useEffect(() => {
    const first = firstConnection?.[0]?.name;
    if (!didDefaultScope.current && first) {
      didDefaultScope.current = true;
      setScope([first]);
    }
  }, [firstConnection]);

  // Narrows scope to specific schemas — postgres only (see filterCatalogSchemas).
  const [schemaScope, setSchemaScope] = useState<string[]>([]);
  // useConnection, not .find() over the (paginated) connections list.
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const singleConnectionEngine = singleConnectionInfo?.engine;
  useEffect(() => {
    setSchemaScope([]);
  }, [singleConnection]);

  // Restores the "guess relations" toggle per connection whenever the
  // single-connection scope changes (including the initial default above).
  useEffect(() => {
    if (!singleConnection) return;
    try {
      setAutoDetectRelations(localStorage.getItem(autoDetectRelationsKey(singleConnection)) === "1");
    } catch {
      /* ignore (private browsing, quota, etc.) */
    }
  }, [singleConnection]);

  const ask = async (text?: string) => {
    const q = (text ?? question).trim();
    if (!q || busy || scope.length === 0) return;
    setQuestion("");
    setBusy(true);
    setTurn({ question: q, running: true, trace: INITIAL_TRACE });
    const applyToTurn = (event: AiQueryEvent) => setTurn((t) => (t ? applyEvent(t, event) : t));
    try {
      for await (const event of streamAiEvents<AiQueryPlan>(
        "/api/ai/query",
        {
          question: q,
          connections: scope,
          autoDetectRelations,
          schemas: schemaScope.length ? schemaScope : undefined,
        },
        signal(),
      )) {
        applyToTurn(event);
      }
    } catch (e) {
      applyToTurn({ type: "error", message: isAbortError(e) ? "Stopped." : String(e) });
    } finally {
      applyToTurn({ type: "done" });
      setBusy(false);
    }
  };

  const rerun = async (sql: string) => {
    if (!turn?.plan) return;
    const plan = turn.plan;
    setTurn((t) => (t ? { ...t, running: true } : t));
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: plan.target, connections: plan.connections, sql, dialect: plan.dialect }),
        signal: signal(),
      });
      const body = await res.json();
      setTurn((t) =>
        t
          ? {
              ...t,
              running: false,
              plan: { ...plan, sql },
              result: res.ok ? body : undefined,
              error: res.ok ? undefined : body.error,
            }
          : t,
      );
    } catch (e) {
      setTurn((t) => (t ? { ...t, running: false, error: isAbortError(e) ? "Stopped." : String(e) } : t));
    }
  };

  // Saving builds the block from what's on screen — the same view the result
  // is currently rendered with — so the page opens looking like this did.
  const [savingTurn, setSavingTurn] = useState<{ turn: Turn; view: BlockSpec["view"] } | null>(null);
  const savingSpec: BlockSpec | null =
    savingTurn?.turn.plan && savingTurn.turn.result
      ? {
          title: savingTurn.turn.question,
          query: {
            target: savingTurn.turn.plan.target,
            connections: savingTurn.turn.plan.connections,
            sql: savingTurn.turn.plan.sql,
            dialect: savingTurn.turn.plan.dialect,
          },
          view: savingTurn.view,
          linkTo: null,
          cacheSeconds: null,
        }
      : null;

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-64 flex-1">
              <ConnectionScopePicker value={scope} onChange={setScope} />
            </div>
            {singleConnection && singleConnectionEngine === "postgres" && (
              <SchemaScopePicker
                connectionName={singleConnection}
                value={schemaScope}
                onChange={setSchemaScope}
                className="min-w-48"
              />
            )}
            {singleConnection && (
              <label
                className="flex items-center gap-1.5 text-[12.5px] cursor-pointer"
                style={{ color: "var(--muted-foreground)" }}
              >
                <Switch
                  size="sm"
                  checked={autoDetectRelations}
                  onCheckedChange={(checked) => {
                    setAutoDetectRelations(checked);
                    try {
                      localStorage.setItem(autoDetectRelationsKey(singleConnection), checked ? "1" : "0");
                    } catch {
                      /* ignore (private browsing, quota, etc.) */
                    }
                  }}
                />
                Guess relations without a declared FK
              </label>
            )}
          </div>

          <InputGroup className="w-full">
            <InputGroupInput
              autoFocus
              placeholder={
                scope.length === 0
                  ? "Pick a connection to ask about…"
                  : 'e.g. "top 10 customers by order revenue last 90 days"'
              }
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && ask()}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                disabled={!busy && (!question.trim() || scope.length === 0)}
                onClick={() => (busy ? stop() : ask())}
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {busy ? "Stop" : "Ask"}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </CardContent>
      </Card>

      {!turn && (
        <Card>
          <CardContent>
            <p className="px-2 pt-4 pb-2 text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Try one of these:
            </p>
            <div className="flex flex-wrap gap-1.5 px-2 pb-4">
              {EXAMPLE_QUESTIONS.map((example) => (
                <Tooltip key={example}>
                  <TooltipTrigger
                    render={
                      <Chip className="hover:bg-muted" onClick={() => ask(example)}>
                        {example}
                      </Chip>
                    }
                  />
                  <TooltipContent>{example}</TooltipContent>
                </Tooltip>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {turn && (
        <TurnView
          key={turn.question}
          turn={turn}
          onRerun={rerun}
          onSave={(t, view) => setSavingTurn({ turn: t, view })}
          onStop={stop}
        />
      )}
      <SaveDashboardDialog
        open={!!savingTurn}
        onOpenChange={(open) => !open && setSavingTurn(null)}
        defaultName={savingTurn?.turn.question.slice(0, 60) ?? ""}
        spec={savingSpec}
      />
    </div>
  );
}

// Rendered inside Explore's shared History drawer (see app/explore/page.tsx)
// as the "Saved dashboards" tab — reachable from the drawer regardless of which
// Explore tab is active. Pinned pages only, fetched pinned-filtered rather
// than filtered in the browser: the full searchable library lives at
// /dashboards and this is a shortcut to it.
export function SavedDashboardsPanel() {
  const { data: pinned } = useDashboards({ pinnedOnly: true, limit: SAVED_DASHBOARDS_IN_DRAWER });

  return (
    <>
      {(pinned?.length ?? 0) === 0 && (
        <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
          Ask something here, then hit “Save as dashboard” — pin a dashboard to see it in this drawer.
        </p>
      )}
      {(pinned ?? []).map((page) => (
        <div key={page.id} className="panel px-3 py-2 mb-2">
          <Button
            variant="ghost"
            nativeButton={false}
            render={<Link href={`/dashboards/${page.id}`} />}
            className="text-left text-[13px] font-medium w-full justify-start"
          >
            {page.name}
          </Button>
          <div className="flex items-center gap-1 mt-1 flex-wrap">
            {page.tags.map((t) => (
              <span key={t} className="tag" style={{ fontSize: 10 }}>
                {t}
              </span>
            ))}
          </div>
        </div>
      ))}
      <Link href="/dashboards" className="block text-center text-[12.5px] py-2" style={{ color: "var(--primary)" }}>
        View all dashboards →
      </Link>
    </>
  );
}
