import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentTree } from "@/components/browse/document-tree";

function render(value: unknown, expandAll = false, redacted?: Set<string>, ejson = true): string {
  return renderToStaticMarkup(createElement(DocumentTree, { value, expandAll, redacted, ejson }));
}

describe("DocumentTree", () => {
  const doc = {
    _id: { $oid: "65f1c2a0b1c2d3e4f5a6b7c8" },
    total: { $numberLong: "181070" },
    status: "open",
    items: [{ sku: "a", attrs: { color: "teal" } }],
    customer: { email: "a@b.c", name: "Ada" },
  };

  it("renders BSON wrappers as typed values, not nested objects", () => {
    const html = render(doc);
    expect(html).toContain("ObjectId(&#x27;65f1c2a0b1c2d3e4f5a6b7c8&#x27;)");
    expect(html).toContain('title="Int64"');
    expect(html).not.toContain("$oid");
  });

  it("shows SQL JSON that looks like a BSON wrapper as a plain object", () => {
    const html = render({ at: { $date: "2020-01-01" } }, true, undefined, false);
    expect(html).toContain("$date");
    expect(html).not.toContain('title="Date"');
  });

  it("collapses nested objects and arrays until expanded", () => {
    const collapsed = render(doc);
    expect(collapsed).toContain("Array (1)");
    expect(collapsed).toContain("Object (2 fields)");
    expect(collapsed).not.toContain("teal");
    expect(render(doc, true)).toContain("teal");
  });

  it("masks redacted fields by dotted path", () => {
    const html = render(doc, true, new Set(["customer.email"]));
    expect(html).not.toContain("a@b.c");
    expect(html).toContain("Ada");
  });
});
