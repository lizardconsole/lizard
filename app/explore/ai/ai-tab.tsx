"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { AiQueryEvent, SavedQuery } from "@/lib/types";
import { TurnView, type Turn } from "@/app/explore/ai/turn-view";
import { SaveQueryDialog } from "@/app/explore/save-query-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useCatalog } from "@/components/browse/use-catalog";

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

// Same per-connection localStorage-key convention as components/sidebar.tsx's
// loadedSchemasKey — client-only preference, no server-side concept of it.
function autoDetectRelationsKey(connection: string): string {
  return `lizard.ai.autoDetectRelations.${connection}`;
}

const PHASE_LABEL: Record<string, string> = {
  exploring: "Exploring schema…",
  planning: "Writing SQL…",
  executing: "Running query…",
};

function pushTrace(t: Turn, label: string): Turn {
  // Collapse an immediate repeat (e.g. the turn is seeded with "Exploring
  // schema…" before the server's own phase event for it arrives).
  if (t.trace?.[t.trace.length - 1]?.label === label) return t;
  return { ...t, trace: [...(t.trace ?? []), { label }] };
}

function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

// Applies one SSE event (AiQueryEvent, shared verbatim with the server —
// see lib/types/ai.ts) onto the turn it belongs to.
function applyEvent(t: Turn, event: AiQueryEvent): Turn {
  switch (event.type) {
    case "phase":
      return pushTrace(t, PHASE_LABEL[event.phase] ?? event.phase);
    case "tool_call":
      return pushTrace(t, event.label);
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
  // to "the thing currently running."
  const abortRef = useRef<AbortController | null>(null);
  const stop = () => abortRef.current?.abort();
  const { data: catalog } = useCatalog();

  const connections = catalog?.connections.filter((c) => !c.error).map((c) => c.connectionName) ?? [];
  // The switch (below) only ever applies/shows for exactly one selected
  // connection — this is that connection, or null while scope is "All
  // connections"/multiple.
  const singleConnection = scope.length === 1 ? scope[0] : null;

  // Defaults to the first connection rather than "All connections" — once,
  // the first time the list loads, so it doesn't clobber a user's later
  // choice to broaden scope (e.g. clicking "All connections" themselves).
  const didDefaultScope = useRef(false);
  useEffect(() => {
    if (!didDefaultScope.current && connections.length > 0) {
      didDefaultScope.current = true;
      setScope([connections[0]]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connections.length]);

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
    if (!q || busy) return;
    setQuestion("");
    setBusy(true);
    setTurn({ question: q, running: true, trace: [{ label: PHASE_LABEL.exploring }] });
    const applyToTurn = (event: AiQueryEvent) => setTurn((t) => (t ? applyEvent(t, event) : t));
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      // Each question is independent — no prior turns are sent as context.
      // This isn't a chat: every request re-explores the schema from
      // scratch anyway, so replaying old Q&A would only add cost and risk
      // the model conflating an unrelated earlier question.
      const res = await fetch("/api/ai/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          connections: scope.length ? scope : undefined,
          autoDetectRelations,
        }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        applyToTurn({ type: "error", message: body.error ?? "Request failed" });
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buf.indexOf("\n\n")) !== -1) {
          const frame = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          applyToTurn(JSON.parse(line.slice(6)) as AiQueryEvent);
        }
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
    const controller = new AbortController();
    abortRef.current = controller;
    setTurn((t) => (t ? { ...t, running: true } : t));
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: plan.target, connections: plan.connections, sql, dialect: plan.dialect }),
        signal: controller.signal,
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

  const [savingTurn, setSavingTurn] = useState<Turn | null>(null);
  const saveQuery = (t: Turn) => {
    if (!t.plan) return;
    setSavingTurn(t);
  };

  const runSaved = async (sq: SavedQuery) => {
    setTurn({ question: sq.nlPrompt ?? sq.name, running: true, trace: [] });
    const res = await fetch("/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: sq.target, connections: sq.connections, sql: sq.sql, dialect: sq.dialect }),
    });
    const body = await res.json();
    setTurn({
      question: sq.nlPrompt ?? sq.name,
      plan: {
        target: sq.target,
        connections: sq.connections,
        sql: sq.sql,
        dialect: sq.dialect,
        explanation: `Saved query “${sq.name}”.`,
        chartTypeHint: null,
      },
      result: res.ok ? body : undefined,
      error: res.ok ? undefined : body.error,
    });
  };

  const { data: savedQuery } = useQuery<SavedQuery | null>({
    queryKey: ["saved-query", savedQueryId],
    queryFn: async () => {
      const res = await fetch(`/api/saved-queries/${savedQueryId}`);
      return res.ok ? res.json() : null;
    },
    enabled: !!savedQueryId,
  });
  const autoRanId = useRef<string | null>(null);
  useEffect(() => {
    if (!savedQuery) return;
    if (autoRanId.current === savedQuery.id) return;
    autoRanId.current = savedQuery.id;
    runSaved(savedQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedQuery]);

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Chip active={scope.length === 0} onClick={() => setScope([])}>
              All connections
            </Chip>
            {connections.map((c) => (
              <Chip
                key={c}
                active={scope.includes(c)}
                onClick={() => setScope((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]))}
              >
                {c}
              </Chip>
            ))}
            <span className="flex-1" />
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
              placeholder='e.g. "top 10 customers by order revenue last 90 days"'
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && ask()}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton disabled={!busy && !question.trim()} onClick={() => (busy ? stop() : ask())}>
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

      {turn && <TurnView key={turn.question} turn={turn} onRerun={rerun} onSave={saveQuery} onStop={stop} />}
      <SaveQueryDialog
        open={!!savingTurn}
        onOpenChange={(open) => !open && setSavingTurn(null)}
        defaultName={savingTurn?.question.slice(0, 60) ?? ""}
        onSave={async ({ name, shared, tags }) => {
          const plan = savingTurn!.plan!;
          const res = await fetch("/api/saved-queries", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name,
              nlPrompt: savingTurn!.question,
              target: plan.target,
              connections: plan.connections,
              sql: plan.sql,
              dialect: plan.dialect,
              shared,
              tags,
            }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error ?? "Couldn't save query");
          }
          qc.invalidateQueries({ queryKey: ["saved-queries"] });
        }}
      />
    </div>
  );
}

// Rendered inside Explore's shared History drawer (see app/explore/page.tsx)
// as the "Saved queries" tab — kept separate from AiTab since it's reachable
// from the drawer regardless of which Explore tab is active. Shows pinned
// favorites only (not the whole library): at real scale — hundreds of
// connections, hundreds of saved queries — a flat list stuffed into this
// narrow drawer stops being usable, so the full searchable/tag-filterable
// library lives at /queries and this is just a shortcut to it.
// A query saved from the AI tab (has an nlPrompt) replays there, showing the
// original question/explanation; one saved from the SQL tab (no nlPrompt —
// just SQL text) replays in the SQL tab instead, rather than forcing every
// saved query through the AI tab's chat-style framing regardless of origin.
export function savedQueryHref(sq: SavedQuery): string {
  return sq.nlPrompt ? `/explore/ai/${sq.id}` : `/explore/sql/${sq.id}`;
}

export function SavedQueriesPanel() {
  const { data: saved } = useQuery<SavedQuery[]>({
    queryKey: ["saved-queries"],
    queryFn: async () => (await fetch("/api/saved-queries")).json(),
  });
  const pinned = (saved ?? []).filter((sq) => sq.pinned);

  return (
    <>
      {pinned.length === 0 && (
        <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
          {saved?.length
            ? "Pin a saved query to see it here."
            : "Ask something on the Ask AI tab, then hit “Save query”."}
        </p>
      )}
      {pinned.map((sq) => (
        <div key={sq.id} className="panel px-3 py-2 mb-2">
          <Button
            variant="ghost"
            nativeButton={false}
            render={<Link href={savedQueryHref(sq)} />}
            className="text-left text-[13px] font-medium w-full justify-start"
          >
            {sq.name}
          </Button>
          {sq.nlPrompt && (
            <p
              className="text-[11.5px] mt-0.5 truncate"
              style={{ color: "var(--muted-foreground-faint)" }}
              title={sq.nlPrompt}
            >
              {sq.nlPrompt}
            </p>
          )}
          <div className="flex items-center gap-1 mt-1">
            <span className="tag" style={{ fontSize: 10 }}>
              {sq.target}
            </span>
          </div>
        </div>
      ))}
      <Link href="/explore/saved" className="block text-center text-[12.5px] py-2" style={{ color: "var(--primary)" }}>
        View all saved queries →
      </Link>
    </>
  );
}
