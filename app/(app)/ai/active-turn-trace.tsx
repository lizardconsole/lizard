"use client";

import { AgentTrace } from "@/components/ai/agent-trace";
import type { Turn } from "./use-ai-conversation";

export interface ActiveTurnTraceProps {
  turn?: Turn | undefined;
  busy: boolean;
}

export function ActiveTurnTrace({ turn, busy }: ActiveTurnTraceProps) {
  if (!turn?.trace || turn.trace.length === 0) return null;
  return <AgentTrace steps={turn.trace} dbml={turn.dbml} running={busy} />;
}
