import { describe, it, expect, vi } from "vitest";
import type { ModelMessage } from "ai";
import { z } from "zod";
import { aiQueryPlanSchema } from "@/lib/schemas/ai-plan";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("healing");

vi.mock("@/lib/execute", () => ({
  explainGuardedQuery: vi.fn().mockRejectedValue(new Error("syntax error near FROM")),
  runGuardedQuery: vi.fn().mockRejectedValue(new Error("syntax error near FROM")),
}));

vi.mock("@/app/api/ai/provider", () => ({
  getAiModel: vi.fn().mockReturnValue({}),
}));

let capturedMessages: ModelMessage[] | undefined;

vi.mock("@/app/api/ai/generate-text", () => ({
  generateText: vi.fn((params: { messages: ModelMessage[] }) => {
    capturedMessages = params.messages;
    async function* empty() {}
    return [Promise.resolve({ toolCalls: [], responseMessages: [] }), empty()];
  }),
}));

describe("AI Speculative Healing & Structured Plan", () => {
  it("parses query plans with tablesUsed, filtersApplied, and assumptions", () => {
    const rawPlan = {
      target: "single" as const,
      connections: ["ecommerce_db"],
      sql: "SELECT currency, SUM(amount) as total FROM public.payments WHERE status = 'completed' GROUP BY currency",
      dialect: "postgres" as const,
      explanation: "Calculates total payments grouped by currency for completed transactions.",
      tablesUsed: ["payments"],
      filtersApplied: ["status = 'completed'"],
      assumptions: ["currency is ISO 4217"],
      chartTypeHints: ["bar" as const],
      xField: "currency",
      yFields: ["total"],
    };

    const parsed = aiQueryPlanSchema.parse(rawPlan);
    expect(parsed.tablesUsed).toEqual(["payments"]);
    expect(parsed.filtersApplied).toEqual(["status = 'completed'"]);
    expect(parsed.assumptions).toEqual(["currency is ISO 4217"]);
    expect(parsed.xField).toBe("currency");
  });

  it("handles backward compatibility when structured insight fields are omitted", () => {
    const legacyPlan = {
      target: "single" as const,
      connections: ["ecommerce_db"],
      sql: "SELECT count(*) FROM orders",
      dialect: "postgres" as const,
      explanation: "Count orders",
    };

    const parsed = aiQueryPlanSchema.parse(legacyPlan);
    expect(parsed.tablesUsed).toEqual([]);
    expect(parsed.filtersApplied).toEqual([]);
    expect(parsed.assumptions).toEqual([]);
  });
});

describe("healPlan auto-healing repair prompt", () => {
  it("includes the original question messages, not just the exploration trace", async () => {
    const { initMetadataDb } = await import("@/lib/metadata/store");
    await initMetadataDb();
    const { healPlan } = await import("@/app/api/ai/agent");
    const { OnDemandCatalog } = await import("@/lib/introspect/scope-expansion");

    const planSchema = z.object({
      target: z.literal("single"),
      dialect: z.literal("postgres"),
      connections: z.array(z.string()),
      sql: z.string(),
    });

    const originalMessages: ModelMessage[] = [{ role: "user", content: "how many orders were placed last month?" }];
    const onDemandCatalog = new OnDemandCatalog({ connections: [], virtualFks: [] }, ["db"], {});

    const gen = healPlan({
      plan: { target: "single", dialect: "postgres", connections: ["db"], sql: "SELECT 1" },
      responseMessages: [{ role: "assistant", content: "exploring tables" }],
      finalToolCallId: "call_1",
      messages: originalMessages,
      finalTool: { name: "submit_plan", description: "submit the plan", schema: planSchema },
      tools: {},
      skeleton: { text: "", complete: true, coveredTables: new Set() },
      rules: "",
      today: "2026-01-01",
      signal: new AbortController().signal,
      actor: "test-actor",
      forcedConnection: null,
      onDemandCatalog,
    });

    let step = await gen.next();
    while (!step.done) step = await gen.next();

    expect(capturedMessages).toBeDefined();
    expect(capturedMessages).toEqual(expect.arrayContaining(originalMessages));
    expect(capturedMessages?.[0]).toEqual(originalMessages[0]);
  });
});
