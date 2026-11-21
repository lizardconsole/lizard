import { describe, it, expect } from "vitest";
import { schema2prompt } from "@/lib/introspect/dbml";

function fenced(...lines: string[]): string {
  return ["```dbml", ...lines, "```"].join("\n");
}

describe("schema2prompt", () => {
  it("wraps the schema in a dbml code fence", () => {
    expect(schema2prompt('Table "users" {\n  "id" int4\n}')).toBe(fenced("Table users {", "  id int4", "}"));
  });

  it("drops quotes around plain table and column names", () => {
    const dbml = ['Table "public"."customers" {', '  "id" int4 [pk]', '  "full_name" text', "}"].join("\n");

    expect(schema2prompt(dbml)).toBe(fenced("Table public.customers {", "  id int4 [pk]", "  full_name text", "}"));
  });

  it("keeps quotes on names and types with spaces or commas", () => {
    const dbml = ['Table "order items" {', '  "unit price" numeric', '  "stats" "map<string, int>"', "}"].join("\n");

    expect(schema2prompt(dbml)).toBe(fenced('Table "order items" {', '  "unit price" numeric', '  stats "map<string, int>"', "}"));
  });

  it("leaves notes, default expressions and comments untouched", () => {
    const dbml = [
      '// connection "shop" — mysql database "shop"',
      'Table "orders" {',
      "  \"id\" int4 [default: `nextval('orders_id_seq'::regclass)`]",
      '  "meta" jsonb [note: \'e.g. {"a": 1} — it\\\'s sampled\']',
      "}",
    ].join("\n");

    expect(schema2prompt(dbml)).toBe(
      fenced(
        '// connection "shop" — mysql database "shop"',
        "Table orders {",
        "  id int4 [default: `nextval('orders_id_seq'::regclass)`]",
        "  meta jsonb [note: 'e.g. {\"a\": 1} — it\\'s sampled']",
        "}",
      ),
    );
  });

  it("strips quoted names in refs but keeps dotted Mongo paths quoted", () => {
    expect(schema2prompt('Ref: "public"."orders"."customer_id" > "public"."customers"."id"')).toBe(
      fenced("Ref: public.orders.customer_id > public.customers.id"),
    );
    expect(schema2prompt('Ref: "events"."orders"."customer.id" > "public"."customers"."id"')).toBe(
      fenced('Ref: events.orders."customer.id" > public.customers.id'),
    );
    expect(schema2prompt('  "items[].attrs.<key>" text')).toBe(fenced('  "items[].attrs.<key>" text'));
  });

  it("does not misalign quotes after a stray double quote in a note", () => {
    const dbml = ['Table "screens" {', '  "size" int4 [note: \'5" diagonal\']', '  "model" text', "}"].join("\n");

    expect(schema2prompt(dbml)).toBe(fenced("Table screens {", "  size int4 [note: '5\" diagonal']", "  model text", "}"));
  });
});
