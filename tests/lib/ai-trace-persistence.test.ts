import { describe, it, expect, beforeEach } from "vitest";
import { appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { saveConversation, loadConversation, type ConversationRecord } from "@/app/(app)/ai/ai-conversations-store";

describe("Agent Trace & Persistence", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    globalThis.localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      length: store.size,
    } as unknown as Storage;
  });

  it("appends trace steps without duplicating identical adjacent labels unless they have details", () => {
    let steps: TraceStep[] = [];
    steps = appendTraceStep(steps, "Exploring schema…");
    expect(steps.length).toBe(1);

    // Adjacent identical label without details is ignored
    steps = appendTraceStep(steps, "Exploring schema…");
    expect(steps.length).toBe(1);

    // Step with dbml or details is added
    steps = appendTraceStep(steps, {
      label: "→ 1 table: orders",
      name: "describe_table",
      output: { columns: 5 },
      dbml: "Table orders { id int }",
    });
    expect(steps.length).toBe(2);
    expect(steps[1]?.name).toBe("describe_table");
    expect(steps[1]?.dbml).toBe("Table orders { id int }");
  });

  it("extracts trace labels from stream events", () => {
    expect(traceLabelFor({ type: "phase", phase: "exploring" })).toBe("Exploring schema…");
    expect(traceLabelFor({ type: "phase", phase: "planning" })).toBe("Writing SQL…");
    expect(traceLabelFor({ type: "tool_call", id: "1", name: "describe_table", label: "Inspect table orders" })).toBe(
      "Inspect table orders",
    );
    expect(traceLabelFor({ type: "tool_result", id: "1", name: "describe_table", summary: "1 table: orders (12 columns)" })).toBe(
      "→ 1 table: orders (12 columns)",
    );
  });

  it("persists and restores conversation records", () => {
    const record: ConversationRecord = {
      id: "conv-123",
      title: "How many users signed up today?",
      scope: ["main-db"],
      schemaScope: ["public"],
      createdAt: 1000,
      updatedAt: 2000,
      turns: [
        {
          id: 1,
          question: "How many users signed up today?",
          plan: {
            target: "single",
            connections: ["main-db"],
            sql: 'SELECT count(*) FROM "public"."users" WHERE created_at >= CURRENT_DATE',
            dialect: "postgres",
            explanation: "Counts users from today",
            tablesUsed: ["users"],
            filtersApplied: ["created_at >= CURRENT_DATE"],
            assumptions: [],
            chartTypeHints: ["table"],
            yFields: [],
          },
        },
      ],
    };

    saveConversation(record);
    const loaded = loadConversation("conv-123");

    expect(loaded).toBeDefined();
    expect(loaded?.turns.length).toBe(1);
    expect(loaded?.turns[0]?.question).toBe("How many users signed up today?");
    expect(loaded?.turns[0]?.plan?.sql).toContain("SELECT count(*)");
  });
});
