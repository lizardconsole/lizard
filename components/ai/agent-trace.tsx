"use client";

import { useState, useMemo, type ComponentProps } from "react";
import {
  Loader2,
  Table as TableIcon,
  Activity,
  Code2,
  CheckCircle2,
  Wrench,
  Sparkles,
  ChevronRight,
  ChevronDown,
  Database,
  Copy,
  Check,
  Search,
  Bot,
  Layers,
  FileText,
} from "lucide-react";
import type { AiStreamEvent } from "@/lib/types";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DBMLDiagram } from "@/components/ai/dbml-diagram";
import { cn } from "@/lib/utils";

export type TraceStepType = "phase" | "tool_call" | "tool_result" | "info" | "dbml" | string;

export interface TraceStep {
  id?: string | undefined;
  label: string;
  type?: TraceStepType | undefined;
  name?: string | undefined;
  summary?: string | undefined;
  input?: unknown;
  output?: unknown;
  dbml?: string | undefined;
  timestamp?: number | undefined;
}

const PHASE_LABEL: Record<string, string> = {
  exploring: "Exploring schema…",
  planning: "Writing SQL…",
  validating: "Checking queries…",
  executing: "Running query…",
};

export const INITIAL_TRACE: TraceStep[] = [{ label: PHASE_LABEL.exploring ?? "Exploring…", type: "phase" }];

function traceLabelFor(event: AiStreamEvent<unknown>): string | null {
  if (event.type === "phase") return PHASE_LABEL[event.phase] ?? event.phase;
  if (event.type === "tool_call") return event.label;
  if (event.type === "tool_result") return `→ ${event.summary}`;
  return null;
}

export function traceStepFor(event: AiStreamEvent<unknown>): TraceStep | null {
  const label = traceLabelFor(event);
  if (!label) return null;
  return {
    label,
    type: event.type,
    name: "name" in event ? event.name : undefined,
    input: "input" in event ? event.input : undefined,
    output: "output" in event ? event.output : undefined,
    dbml: "dbml" in event && typeof event.dbml === "string" ? event.dbml : undefined,
  };
}

export function appendTraceStep(steps: TraceStep[] | undefined, stepOrLabel: string | TraceStep, extra?: Partial<TraceStep>): TraceStep[] {
  const current = steps ?? [];
  const item: TraceStep =
    typeof stepOrLabel === "string"
      ? { label: stepOrLabel, timestamp: Date.now(), ...extra }
      : { ...stepOrLabel, timestamp: stepOrLabel.timestamp ?? Date.now(), ...extra };

  if (current.length > 0 && current.at(-1)?.label === item.label && !item.dbml && !item.output) {
    return current;
  }
  return [...current, item];
}

export interface AgentTraceProps {
  steps: TraceStep[] | undefined;
  dbml?: string[] | undefined;
  running?: boolean | undefined;
  variant?: "badge" | "button" | "minimal" | undefined;
  className?: ComponentProps<"div">["className"] | undefined;
}

interface CopyButtonProps {
  text: string;
  label?: string;
}

function CopyButton({ text, label }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  return (
    <button
      type="button"
      onClick={copy}
      title={label ?? "Copy to clipboard"}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
    >
      {copied ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
      {copied ? "Copied" : label}
    </button>
  );
}

interface StepDetailsItemProps {
  step: TraceStep;
  defaultExpanded?: boolean;
}

function StepDetailsItem({ step, defaultExpanded = false }: StepDetailsItemProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const hasDetails =
    step.input !== undefined || step.output !== undefined || (step.dbml && !step.label.includes("ERD") && !step.label.includes("DBML"));

  const isInitialFeed = step.name === "initial_schema_feed";
  const isFinalPlan = step.name === "final_query_plan";
  const isTool = step.type === "tool_call" || (step.name && !isInitialFeed && !isFinalPlan);
  const isResult = step.type === "tool_result" || step.label.startsWith("→");
  const isPhase = step.type === "phase";

  return (
    <div
      className={cn(
        "rounded-lg border transition-colors text-xs overflow-hidden",
        isInitialFeed
          ? "border-primary/30 bg-primary/5 hover:bg-primary/10"
          : isFinalPlan
            ? "border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10"
            : "border-border/40 bg-card/40 hover:bg-card/70",
      )}
    >
      <div
        className={cn("flex items-center justify-between gap-2 p-2.5", hasDetails && "cursor-pointer select-none")}
        onClick={() => hasDetails && setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {isInitialFeed ? (
            <Database className="size-3.5 text-primary shrink-0" />
          ) : isFinalPlan ? (
            <Code2 className="size-3.5 text-emerald-500 shrink-0" />
          ) : isPhase ? (
            <Sparkles className="size-3.5 text-amber-500 shrink-0" />
          ) : isTool ? (
            <Wrench className="size-3.5 text-blue-500 shrink-0" />
          ) : isResult ? (
            <CheckCircle2 className="size-3.5 text-emerald-500 shrink-0" />
          ) : (
            <Activity className="size-3.5 text-muted-foreground shrink-0" />
          )}

          <span className="font-medium text-foreground truncate">{step.label}</span>

          {step.name && (
            <span
              className={cn(
                "font-mono text-[10px] px-1.5 py-0.2 rounded shrink-0",
                isInitialFeed
                  ? "bg-primary/15 text-primary font-medium"
                  : isFinalPlan
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-medium"
                    : "bg-muted text-muted-foreground",
              )}
            >
              {step.name}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasDetails && (
            <button type="button" className="text-muted-foreground hover:text-foreground p-0.5">
              {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>
          )}
        </div>
      </div>

      {expanded && hasDetails && (
        <div className="px-3 pb-3 pt-1 border-t border-border/30 space-y-2.5 font-mono text-[11px] bg-background/50">
          {step.input !== undefined && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[10px] uppercase font-bold text-muted-foreground">Input</p>
                <CopyButton text={typeof step.input === "string" ? step.input : JSON.stringify(step.input, null, 2)} label="Copy input" />
              </div>
              <pre className="p-2 rounded bg-muted/40 overflow-x-auto text-foreground/80 max-h-56 scrollbar-thin">
                {typeof step.input === "string" ? step.input : JSON.stringify(step.input, null, 2)}
              </pre>
            </div>
          )}
          {step.output !== undefined && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[10px] uppercase font-bold text-muted-foreground">
                  {isInitialFeed ? "Data & Schema Fed to LLM" : isFinalPlan ? "Generated Query Plan" : "Output"}
                </p>
                <CopyButton
                  text={typeof step.output === "string" ? step.output : JSON.stringify(step.output, null, 2)}
                  label="Copy output"
                />
              </div>
              <pre className="p-2 rounded bg-muted/40 overflow-x-auto text-foreground/80 max-h-64 scrollbar-thin">
                {typeof step.output === "string" ? step.output : JSON.stringify(step.output, null, 2)}
              </pre>
            </div>
          )}
          {step.dbml && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[10px] uppercase font-bold text-muted-foreground">Schema Definition Excerpt</p>
                <CopyButton text={step.dbml} label="Copy Schema" />
              </div>
              <pre className="p-2 rounded bg-muted/40 overflow-x-auto text-foreground/80 max-h-56 scrollbar-thin">{step.dbml}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface LlmDataFeedTabProps {
  steps: TraceStep[];
  combinedDBML: string;
}

function LlmDataFeedTab({ steps, combinedDBML }: LlmDataFeedTabProps) {
  const initialFeed = steps.find((s) => s.name === "initial_schema_feed");
  const finalPlan = steps.find((s) => s.name === "final_query_plan");
  const toolSteps = steps.filter((s) => s.name && s.name !== "initial_schema_feed" && s.name !== "final_query_plan");

  const feedOutput = (initialFeed?.output ?? {}) as Record<string, unknown>;

  return (
    <div className="flex-1 min-h-0 p-4 overflow-y-auto scrollbar-thin space-y-4 max-w-4xl mx-auto">
      {/* Overview Card */}
      <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary border border-primary/20">
              <Bot className="size-4" />
            </div>
            <div>
              <h3 className="text-xs font-semibold text-foreground">Data Fed to LLM Context</h3>
              <p className="text-[11px] text-muted-foreground">
                Exact prompt, schema skeleton, tool inputs/outputs, and dialect rules provided to the model
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <div className="p-2.5 rounded-lg bg-muted/30 border border-border/40">
            <span className="text-[10px] uppercase font-semibold text-muted-foreground block mb-0.5">Question / Prompt</span>
            <span className="font-medium text-foreground line-clamp-2">{String(feedOutput.question || feedOutput.prompt || "—")}</span>
          </div>
          <div className="p-2.5 rounded-lg bg-muted/30 border border-border/40">
            <span className="text-[10px] uppercase font-semibold text-muted-foreground block mb-0.5">Scope</span>
            <span className="font-mono text-[11px] text-foreground">
              {Array.isArray(feedOutput.scope) ? feedOutput.scope.join(", ") : "All in scope"}
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-muted/30 border border-border/40">
            <span className="text-[10px] uppercase font-semibold text-muted-foreground block mb-0.5">Skeleton Detail</span>
            <span className="font-mono text-[11px] text-primary font-medium">
              {String(feedOutput.skeletonDetail || (combinedDBML ? "dbml" : "standard"))}
            </span>
          </div>
        </div>
      </div>

      {/* Initial Schema Fed to LLM */}
      <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="size-4 text-primary" />
            <h4 className="text-xs font-semibold text-foreground">Initial Schema Skeleton (Prompt Payload)</h4>
          </div>
          <CopyButton text={String(feedOutput.skeletonText || combinedDBML || "")} label="Copy Initial Schema" />
        </div>
        <pre className="p-3 rounded-lg bg-muted/40 font-mono text-[11px] text-foreground/85 max-h-72 overflow-x-auto scrollbar-thin border border-border/30">
          {String(feedOutput.skeletonText || combinedDBML || "No raw skeleton text available.")}
        </pre>
      </div>

      {/* System Rules Injected */}
      {Boolean(feedOutput.systemRules) && (
        <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="size-4 text-amber-500" />
              <h4 className="text-xs font-semibold text-foreground">System Rules & Dialect Guardrails</h4>
            </div>
            <CopyButton text={String(feedOutput.systemRules)} label="Copy Rules" />
          </div>
          <pre className="p-3 rounded-lg bg-muted/40 font-mono text-[11px] text-foreground/85 max-h-48 overflow-x-auto scrollbar-thin border border-border/30">
            {String(feedOutput.systemRules)}
          </pre>
        </div>
      )}

      {/* Tool Exploration Interleaving */}
      {toolSteps.length > 0 && (
        <div className="rounded-xl border border-border/60 bg-card p-4 shadow-sm space-y-2">
          <div className="flex items-center gap-2 mb-2">
            <Layers className="size-4 text-blue-500" />
            <h4 className="text-xs font-semibold text-foreground">Tool Introspection Exchanges ({toolSteps.length})</h4>
          </div>
          <div className="space-y-2">
            {toolSteps.map((s, idx) => (
              <StepDetailsItem key={idx} step={s} defaultExpanded={false} />
            ))}
          </div>
        </div>
      )}

      {/* Final Generated Plan */}
      {finalPlan && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4 shadow-sm space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Code2 className="size-4 text-emerald-500" />
              <h4 className="text-xs font-semibold text-foreground">Final Generated Query Plan</h4>
            </div>
            <CopyButton text={JSON.stringify(finalPlan.output, null, 2)} label="Copy Plan" />
          </div>
          <pre className="p-3 rounded-lg bg-muted/40 font-mono text-[11px] text-foreground/85 max-h-56 overflow-x-auto scrollbar-thin border border-border/30">
            {typeof finalPlan.output === "string" ? finalPlan.output : JSON.stringify(finalPlan.output, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

export function AgentTrace({ steps, dbml: explicitDBML, running, variant = "badge", className }: AgentTraceProps) {
  const [open, setOpen] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");

  // Extract combined DBML from props or collected steps
  const dbmlPieces = useMemo(() => {
    if (explicitDBML && explicitDBML.length > 0) return explicitDBML;
    const pieces: string[] = [];
    for (const step of steps ?? []) {
      if (step.dbml && !pieces.includes(step.dbml)) {
        pieces.push(step.dbml);
      }
      if (typeof step.output === "string" && (step.output.includes("Table ") || step.output.includes("Ref:"))) {
        if (!pieces.includes(step.output)) pieces.push(step.output);
      }
    }
    return pieces;
  }, [explicitDBML, steps]);
  const combinedDBML = dbmlPieces.join("\n\n").trim();

  const hasDBML = combinedDBML.length > 0;
  const defaultTab = hasDBML ? "diagram" : "trace";

  const filteredSteps = useMemo(() => {
    if (!steps) return [];
    if (!searchFilter.trim()) return steps;
    const q = searchFilter.toLowerCase();
    return steps.filter((s) => {
      if (s.label.toLowerCase().includes(q)) return true;
      if (s.name?.toLowerCase().includes(q)) return true;
      if (typeof s.input === "string" && s.input.toLowerCase().includes(q)) return true;
      if (typeof s.output === "string" && s.output.toLowerCase().includes(q)) return true;
      if (typeof s.dbml === "string" && s.dbml.toLowerCase().includes(q)) return true;
      return false;
    });
  }, [steps, searchFilter]);

  if (!steps || steps.length === 0) return null;

  return (
    <div className={className}>
      {variant === "button" ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setOpen(true)}
          className="h-7 px-2.5 text-xs gap-1.5 font-normal border-border/70 hover:bg-muted/60"
        >
          {running ? (
            <Loader2 className="size-3.5 animate-spin text-primary shrink-0" />
          ) : (
            <Activity className="size-3.5 text-primary shrink-0" />
          )}
          <span>Agent Trace</span>
          {hasDBML && (
            <span className="flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.2 rounded-full bg-primary/10 text-primary border border-primary/20">
              <TableIcon className="size-2.5" />
              <span>ERD</span>
            </span>
          )}
          {steps.length > 0 && <span className="text-[10.5px] text-muted-foreground font-mono">({steps.length})</span>}
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            "inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer select-none py-1 px-1.5 rounded-md hover:bg-muted/40",
            running && "text-amber-600 dark:text-amber-400",
          )}
        >
          {running ? (
            <Loader2 className="size-3.5 animate-spin text-amber-500 shrink-0" />
          ) : (
            <Sparkles className="size-3.5 text-primary shrink-0" />
          )}
          <span className="font-medium truncate max-w-72">{running ? steps.at(-1)?.label : "Agent Trace & Schema"}</span>
          {hasDBML && (
            <span className="flex items-center gap-0.5 text-[10.5px] font-semibold text-primary shrink-0">
              <TableIcon className="size-2.5" />
              <span>ERD</span>
            </span>
          )}
          {steps.length > 0 && (
            <span className="text-[11px] text-muted-foreground/80 font-mono">
              · {steps.length} step{steps.length > 1 ? "s" : ""}
            </span>
          )}
        </button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          size="full"
          className="w-[94vw] max-w-6xl h-[85vh] max-h-[85vh] flex flex-col p-0 gap-0 overflow-hidden bg-background"
        >
          <DialogHeader className="px-4 py-3 border-b border-border/70 flex flex-row items-center justify-between shrink-0 bg-card/60">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary border border-primary/20">
                <Database className="size-4" />
              </div>
              <div>
                <DialogTitle className="text-sm font-semibold flex items-center gap-2">
                  <span>Agent Trace & ERD Schema</span>
                  {running ? (
                    <span className="flex items-center gap-1 text-[11px] font-normal px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                      <Loader2 className="size-3 animate-spin" />
                      Exploring…
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-[11px] font-normal px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                      <Check className="size-3" />
                      Completed ({steps.length} steps)
                    </span>
                  )}
                </DialogTitle>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Inspect data fed to LLM, tool introspection timeline, and interactive visual ERD diagram
                </p>
              </div>
            </div>
          </DialogHeader>

          {/* Body Tabs */}
          <Tabs defaultValue={defaultTab} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="px-4 pt-2.5 pb-2 border-b border-border/40 bg-muted/20 flex items-center justify-between shrink-0">
              <TabsList className="h-8 p-0.5 bg-muted/60 border border-border/50">
                <TabsTrigger value="diagram" className="text-xs gap-1.5 h-7 px-3">
                  <TableIcon className="size-3.5" />
                  <span>ERD Diagram</span>
                </TabsTrigger>
                <TabsTrigger value="trace" className="text-xs gap-1.5 h-7 px-3">
                  <Activity className="size-3.5" />
                  <span>Execution Trace ({steps.length})</span>
                </TabsTrigger>
                <TabsTrigger value="llm-feed" className="text-xs gap-1.5 h-7 px-3">
                  <Bot className="size-3.5" />
                  <span>Data Fed to LLM</span>
                </TabsTrigger>
                {hasDBML && (
                  <TabsTrigger value="code" className="text-xs gap-1.5 h-7 px-3">
                    <Code2 className="size-3.5" />
                    <span>Schema Definition</span>
                  </TabsTrigger>
                )}
              </TabsList>
            </div>

            {/* Diagram View */}
            <TabsContent value="diagram" className="flex-1 min-h-0 p-3 m-0 flex flex-col overflow-hidden">
              <DBMLDiagram dbml={dbmlPieces} height="100%" className="flex-1 min-h-0 border-0 shadow-none rounded-lg" />
            </TabsContent>

            {/* Trace Steps View */}
            <TabsContent value="trace" className="flex-1 min-h-0 p-4 m-0 overflow-y-auto scrollbar-thin">
              <div className="max-w-3xl mx-auto space-y-3">
                <div className="flex items-center justify-between gap-3 pb-1.5 border-b border-border/40">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Filter trace steps, tools, tables…"
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      className="h-7.5 pl-8 text-xs"
                    />
                  </div>
                  <span className="text-xs text-muted-foreground font-mono shrink-0">
                    {filteredSteps.length} of {steps.length} events
                  </span>
                </div>
                <div className="space-y-2">
                  {filteredSteps.map((step, i) => (
                    <StepDetailsItem key={i} step={step} defaultExpanded={step.name === "initial_schema_feed"} />
                  ))}
                  {filteredSteps.length === 0 && (
                    <div className="text-center py-8 text-xs text-muted-foreground">No trace steps match &quot;{searchFilter}&quot;</div>
                  )}
                </div>
              </div>
            </TabsContent>

            {/* Data Fed to LLM View */}
            <TabsContent value="llm-feed" className="flex-1 min-h-0 m-0 flex flex-col overflow-y-auto scrollbar-thin">
              <LlmDataFeedTab steps={steps} combinedDBML={combinedDBML} />
            </TabsContent>

            {/* Schema Code View */}
            {hasDBML && (
              <TabsContent value="code" className="flex-1 min-h-0 p-3 m-0 flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 flex flex-col rounded-xl border border-border/70 overflow-hidden bg-background shadow-xs">
                  <div className="px-4 py-2 border-b border-border/60 bg-muted/40 flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2">
                      <Code2 className="size-4 text-primary" />
                      <span className="text-xs font-semibold text-foreground">Schema Definition</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-muted text-muted-foreground">
                        {combinedDBML.split("\n").length} lines
                      </span>
                    </div>
                    <CopyButton text={combinedDBML} label="Copy Schema" />
                  </div>
                  <pre className="flex-1 min-h-0 overflow-auto p-4 text-xs font-mono text-foreground/90 whitespace-pre leading-relaxed select-text scrollbar-thin bg-card/40">
                    {combinedDBML}
                  </pre>
                </div>
              </TabsContent>
            )}
          </Tabs>
        </DialogContent>
      </Dialog>
    </div>
  );
}
