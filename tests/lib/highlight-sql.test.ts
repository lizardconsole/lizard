import { describe, it, expect } from "vitest";
import { highlightSql } from "@/lib/code-editor";

describe("highlightSql", () => {
  it("wraps keywords and strings in the shared token classes", () => {
    const html = highlightSql("select * from users where name = 'ada'");
    expect(html).toContain('<span class="token keyword">select</span>');
    expect(html).toContain('<span class="token string">&#39;ada&#39;</span>');
  });

  it("escapes markup so a query can never inject html", () => {
    const html = highlightSql("select '<img src=x onerror=alert(1)>' as x");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("round-trips the source text once tags are stripped", () => {
    const sql = "select a, b from t where a > 1 and b < 2";
    const text = highlightSql(sql)
      .replace(/<[^>]+>/g, "")
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'");
    expect(text).toBe(sql);
  });
});
