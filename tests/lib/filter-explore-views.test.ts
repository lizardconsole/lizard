import { describe, it, expect } from "vitest";
import type { ExploreView } from "@/lib/types";
import { filterViews, viewConnections, viewTags } from "@/app/(app)/views/filter-views";

function view(name: string, connections: string[], tags: string[]): ExploreView {
  return {
    id: name,
    ownerId: "u1",
    shared: false,
    name,
    connections,
    tags,
    pinned: false,
    createdAt: "",
    updatedAt: "",
    spec: { query: { target: "single", sql: "SELECT 1", dialect: "postgres" }, view: { kind: "table" } },
  };
}

const views = [
  view("Weekly signups", ["app_db"], ["growth", "Weekly"]),
  view("Revenue by plan", ["billing"], ["finance"]),
  view("Signup funnel", ["app_db", "events"], ["growth"]),
];

describe("filterViews", () => {
  it("returns everything with empty filters", () => {
    expect(filterViews(views, { q: "", tags: [] })).toHaveLength(3);
  });

  it("matches names case-insensitively", () => {
    expect(filterViews(views, { q: "  SIGNUP ", tags: [] }).map((v) => v.name)).toEqual(["Weekly signups", "Signup funnel"]);
  });

  it("requires every selected tag, ignoring case", () => {
    expect(filterViews(views, { q: "", tags: ["growth", "weekly"] }).map((v) => v.name)).toEqual(["Weekly signups"]);
  });

  it("combines name and tag filters", () => {
    expect(filterViews(views, { q: "funnel", tags: ["growth"] }).map((v) => v.name)).toEqual(["Signup funnel"]);
    expect(filterViews(views, { q: "funnel", tags: ["finance"] })).toEqual([]);
  });
});

describe("filter options", () => {
  it("lists distinct sorted connections and tags", () => {
    expect(viewConnections(views)).toEqual(["app_db", "billing", "events"]);
    expect(viewTags(views)).toEqual(["finance", "growth", "Weekly"]);
  });
});
