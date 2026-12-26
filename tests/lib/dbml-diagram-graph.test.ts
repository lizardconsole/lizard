import { describe, it, expect } from "vitest";
import { layoutDBMLGraph } from "@/lib/dbml-diagram-graph";
import { parseDBMLToGraph } from "@/app/api/ai/dbml-graph/parse";

describe("parseDBMLToGraph", () => {
  it("parses DBML tables and relationships into a structured graph", () => {
    const dbml = `
      Table "public"."users" {
        "id" int [pk, increment]
        "username" varchar [not null, unique]
        "email" varchar [not null]
        "created_at" timestamp [default: \`now()\`]
        note: 'Stores user credentials'
      }

      Table "public"."orders" {
        "id" int [pk]
        "user_id" int [not null]
        "total" decimal
        "status" varchar [note: 'enum: pending | completed']
      }

      Ref: "public"."orders"."user_id" > "public"."users"."id"
    `;

    const graph = parseDBMLToGraph([dbml]);
    expect(graph.tables.length).toBe(2);
    expect(graph.relationships.length).toBe(1);

    const users = graph.tables.find((t) => t.name === "users");
    expect(users).toBeDefined();
    expect(users?.schema).toBe("public");
    expect(users?.note).toBe("Stores user credentials");

    const idField = users?.fields.find((f) => f.name === "id");
    expect(idField?.pk).toBe(true);

    const usernameField = users?.fields.find((f) => f.name === "username");
    expect(usernameField?.unique).toBe(true);
    expect(usernameField?.notNull).toBe(true);

    const ordersUserId = graph.tables.find((t) => t.name === "orders")?.fields.find((f) => f.name === "user_id");
    expect(ordersUserId?.isForeignKey).toBe(true);

    const rel = graph.relationships[0];
    expect(rel?.fromTable).toBe("orders");
    expect(rel?.toTable).toBe("users");
    expect(rel?.fromColumns).toEqual(["user_id"]);
    expect(rel?.toColumns).toEqual(["id"]);
  });

  it("rejects DBML the parser can't read instead of guessing", () => {
    const raw = `
      Table posts {
        id integer [pk]
        author_id integer
      }

      Ref: posts.author_id > users.id
    `;
    expect(() => parseDBMLToGraph([raw])).toThrow(/isn't valid DBML/);
  });

  it("shows a schema only for tables written with one", () => {
    const graph = parseDBMLToGraph([
      `
      Table orders {
        id int [pk]
      }
      Table "public"."users" {
        id int [pk]
      }
      Table "sales"."invoices" {
        id int [pk]
      }
    `,
    ]);
    const displayed = Object.fromEntries(graph.tables.map((t) => [t.name, t.displaySchema]));
    expect(displayed).toEqual({ orders: null, users: "public", invoices: "sales" });
  });

  it("layouts the graph with Dagre coordinates", () => {
    const dbml = `
      Table users {
        id int [pk]
        name text
      }
      Table orders {
        id int [pk]
        user_id int
      }
      Ref: orders.user_id > users.id
    `;
    const graph = parseDBMLToGraph([dbml]);
    const positions = layoutDBMLGraph(graph, "LR");

    expect(positions.size).toBe(2);
    for (const [, pos] of positions) {
      expect(typeof pos.x).toBe("number");
      expect(typeof pos.y).toBe("number");
    }
  });
});
