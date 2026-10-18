"use client";

import { useId, useState } from "react";
import { Ban, Check, CircleAlert, Copy, Loader2, Play, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useCopy } from "@/hooks/copy";
import { useConfirm } from "@/hooks/alert";
import { buildIndexScript } from "@/lib/ai/index-coverage";
import type { IndexDoctorConnection, IndexSuggestion } from "@/lib/types";
import { useIndexApply, type IndexApplyStatus } from "./use-index-apply";

interface IndexScriptProps {
  connection: IndexDoctorConnection;
  suggestions: IndexSuggestion[];
}

interface ApplyStatusRowProps {
  name: string;
  status: IndexApplyStatus;
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function ApplyStatusRow({ name, status }: ApplyStatusRowProps) {
  const detail =
    status.status === "applied"
      ? `created in ${formatDuration(status.durationMs)}`
      : status.status === "skipped"
        ? status.reason
        : status.status === "failed"
          ? status.message
          : status.status === "applying"
            ? "building…"
            : "queued";
  return (
    <li className="flex items-start gap-2 text-[12px]">
      <span className="mt-0.5 shrink-0">
        {status.status === "applying" && <Loader2 className="size-3.5 animate-spin" />}
        {status.status === "applied" && <Check className="size-3.5" style={{ color: "var(--success)" }} />}
        {status.status === "skipped" && <SkipForward className="size-3.5 text-muted-foreground" />}
        {status.status === "failed" && <CircleAlert className="size-3.5" style={{ color: "var(--destructive)" }} />}
        {status.status === "queued" && <span className="block size-3.5 rounded-full border" />}
      </span>
      <span className="code">{name}</span>
      <span className={status.status === "failed" ? "text-destructive" : "text-muted-foreground"}>— {detail}</span>
    </li>
  );
}

export function IndexScript({ connection, suggestions }: IndexScriptProps) {
  const switchId = useId();
  const [concurrent, setConcurrent] = useState(true);
  const [copyState, copy] = useCopy({ resetMs: 1200 });
  const copied = copyState === copy.state.Copied;
  const { state: applyState, apply, cancel } = useIndexApply();
  const confirmApply = useConfirm({ confirmLabel: "Create indexes", destructive: false });
  const isPostgres = connection.engine === "postgres";
  const runConcurrently = isPostgres && concurrent;
  const script = buildIndexScript(suggestions, {
    connection: connection.label,
    engine: connection.engine,
    concurrent: runConcurrently,
  });
  const statuses = Object.entries(applyState.statuses);
  const applied = statuses.filter(([, s]) => s.status === "applied").length;

  async function handleApply() {
    const count = `${suggestions.length} index${suggestions.length === 1 ? "" : "es"}`;
    const description = runConcurrently
      ? "Builds run one at a time with CONCURRENTLY, so writes keep working. Large tables can take a while."
      : isPostgres
        ? "Each build blocks writes to its table until it finishes."
        : "MySQL builds each index online, one at a time.";
    if (!(await confirmApply(`Create ${count} on "${connection.label}"?`, { description }))) return;
    await apply({ connection: connection.name, concurrent: runConcurrently, suggestions });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-muted-foreground">
          {suggestions.length} suggested index{suggestions.length === 1 ? "" : "es"} — review the script before running it.
        </p>
        <div className="flex items-center gap-3">
          {isPostgres && (
            <label htmlFor={switchId} className="flex cursor-pointer items-center gap-2 text-[12px] select-none">
              <Switch id={switchId} checked={concurrent} disabled={applyState.running} onCheckedChange={setConcurrent} />
              {concurrent ? "Concurrent (safe for production)" : "Single script (locks writes)"}
            </label>
          )}
          <Button type="button" variant="secondary" size="sm" onClick={() => copy(script)}>
            {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy all"}
          </Button>
          {connection.canApply &&
            (applyState.running ? (
              <Button type="button" variant="secondary" size="sm" onClick={cancel}>
                <Ban /> Cancel
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={() => void handleApply()}>
                <Play /> Apply
              </Button>
            ))}
        </div>
      </div>
      <pre className="code max-h-[28rem] overflow-auto rounded-md border bg-muted/50 px-3 py-2.5 text-[12px] leading-relaxed whitespace-pre">
        {script}
      </pre>
      {statuses.length > 0 && (
        <div className="rounded-md border px-3 py-2.5">
          <ul className="flex flex-col gap-1.5">
            {statuses.map(([name, status]) => (
              <ApplyStatusRow key={name} name={name} status={status} />
            ))}
          </ul>
          {applyState.error && <p className="mt-2 text-[12px] text-destructive">{applyState.error}</p>}
          {applyState.finished && (
            <p className="mt-2 text-[12px] text-muted-foreground">
              {applied} of {statuses.length} created. Analyze again to refresh the suggestions.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
