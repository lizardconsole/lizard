"use client";

import { Sparkles } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAiConversationContext } from "./ai-conversation-provider";

// Spans the range of what the planner can do: single-table lookups,
// aggregation, trends, top-N, and cross-connection (federated) joins.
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

// The bare route — no active conversation yet. See
// app/(app)/ai/[conversation]/page.tsx for the one with actual data.
export default function Page() {
  const { ask } = useAiConversationContext();

  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6">
      <div
        className="flex size-11 items-center justify-center rounded-2xl"
        style={{ background: "var(--primary-soft)" }}
      >
        <Sparkles className="size-5" style={{ color: "var(--primary)" }} />
      </div>
      <div className="text-center">
        <p className="text-[14px] font-medium">Ask a question about your data</p>
        <p className="text-[13px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
          Plain English in, SQL and a chart out.
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5 justify-center max-w-2xl">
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
    </div>
  );
}
