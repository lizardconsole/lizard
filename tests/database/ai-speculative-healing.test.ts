import { describe, it, expect } from "vitest";
import { aiQueryPlanSchema } from "@/lib/schemas/ai-plan";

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
