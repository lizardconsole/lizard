import { describe, it, expect, beforeEach, vi } from "vitest";
import { appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";

const server = vi.hoisted(() => new Map<string, unknown>());

vi.mock("@/lib/request", () => ({
  request: {
    cache: {
      async get(key: string) {
        return server.has(key) ? structuredClone(server.get(key)) : null;
      },
      async put(key: string, value: unknown) {
        server.set(key, structuredClone(value));
      },
      async remove(key: string) {
        server.delete(key);
      },
    },
  },
}));

const { saveConversation, loadConversation } = await import("@/app/(app)/ai/ai-conversations-store");
type ConversationFields = import("@/app/(app)/ai/ai-conversations-store").ConversationFields;

describe("Agent Trace & Persistence", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    server.clear();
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

  it("persists conversation records to the server cache and restores them", async () => {
    vi.useFakeTimers();
    const record: ConversationFields = {
      id: "conv-123",
      title: "How many users signed up today?",
      scope: ["main-db"],
      schemaScope: ["public"],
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

    await saveConversation(record);
    const loaded = await loadConversation("conv-123");

    expect(loaded?.turns.length).toBe(1);
    expect(loaded?.turns[0]?.question).toBe("How many users signed up today?");
    expect(loaded?.turns[0]?.plan?.sql).toContain("SELECT count(*)");

    await vi.runAllTimersAsync();
    expect((server.get("ai.conversations.conv-123") as ConversationFields).turns).toHaveLength(1);
    expect((server.get("ai.conversations") as { id: string }[]).map((c) => c.id)).toEqual(["conv-123"]);
    vi.useRealTimers();
  });

  it("moves legacy localStorage history to the server cache once", async () => {
    store.set("ai.conversations", JSON.stringify([{ id: "old", title: "Old", scope: [], updatedAt: 1 }]));
    store.set(
      "ai.conversations.old",
      JSON.stringify({ id: "old", title: "Old", scope: [], schemaScope: [], turns: [], createdAt: 1, updatedAt: 1 }),
    );

    vi.resetModules();
    const fresh = await import("@/app/(app)/ai/ai-conversations-store");
    expect((await fresh.listConversations()).map((c) => c.id)).toEqual(["old"]);
    expect(server.get("ai.conversations.old")).toMatchObject({ id: "old" });
    expect(store.has("ai.conversations")).toBe(false);
    expect(store.has("ai.conversations.old")).toBe(false);
  });
});
