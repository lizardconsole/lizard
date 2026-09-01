import { describe, it, expect } from "vitest";

const { parseDashboardPlan, dashboardPlanSchema, datedDashboardPlanSchema } =
  await import("@/app/api/ai/dashboard/plan-schema");
const { DATETIME_UNITS } = await import("@/app/api/ai/dashboard/datetime-default");
const { defaultDatetimeVariable, minutesRange } = await import("@/lib/dashboard-variables");
const { findPreset } = await import("@/lib/date-presets");

const PANEL = {
  title: "Orders",
  chartType: "bar",
  target: "single",
  connections: ["orders_service"],
  sql: "SELECT status, count(*) AS n FROM orders GROUP BY 1",
  dialect: "postgres",
  xField: "status",
  yFields: ["n"],
  seriesField: null,
  w: 6,
  h: 6,
};

function rangeFor(value: unknown, unit: unknown) {
  return parseDashboardPlan({
    name: "D",
    panels: [PANEL],
    variables: [],
    datetime: { value, unit },
  }).plan.datetimeDefault;
}

function planWith(datetime: unknown) {
  return parseDashboardPlan({ name: "D", panels: [PANEL], variables: [], datetime }).plan.datetimeDefault;
}

describe("AI-chosen default range: value + unit", () => {
  it("converts each unit to minutes", () => {
    expect(rangeFor(90, "minutes")).toBe("90");
    expect(rangeFor(6, "hours")).toBe("360");
    expect(rangeFor(30, "days")).toBe("43200");
    expect(rangeFor(2, "weeks")).toBe("20160");
    expect(rangeFor(6, "months")).toBe("259200");
    expect(rangeFor(1, "years")).toBe("525600");
  });

  it("accepts singular and mixed-case units", () => {
    expect(rangeFor(1, "hour")).toBe("60");
    expect(rangeFor(7, "Days")).toBe("10080");
    expect(rangeFor(3, " MONTHS ")).toBe("129600");
  });

  it("degrades junk to no default instead of failing the run", () => {
    expect(rangeFor(30, "fortnights")).toBeNull();
    expect(rangeFor(30, null)).toBeNull();
    expect(rangeFor(null, "days")).toBeNull();
    expect(rangeFor(0, "days")).toBeNull();
    expect(rangeFor(-5, "days")).toBeNull();
    expect(rangeFor("thirty", "days")).toBeNull();
  });

  it("clamps an absurd window rather than trusting it", () => {
    expect(rangeFor(500, "years")).toBe(String(5 * 365 * 24 * 60));
  });

  it("returns a calendar anchor as its preset label, ignoring value", () => {
    expect(rangeFor(null, "this_year")).toBe("This year");
    expect(rangeFor(99, "this year")).toBe("This year");
    expect(rangeFor(null, "This-Year")).toBe("This year");
    expect(rangeFor(null, "last_year")).toBe("Last year");
    expect(rangeFor(null, "today")).toBe("Today");
  });

  it("resolves every unit the enum lets the model emit", () => {
    for (const unit of DATETIME_UNITS) {
      expect(rangeFor(3, unit), unit).not.toBeNull();
    }
  });

  it("drops the datetime field entirely when the date range is off", () => {
    const off = Object.keys(dashboardPlanSchema.shape);
    expect(off).not.toContain("datetime");
    expect(off).not.toContain("wantsDateRange");
    expect(Object.keys(datedDashboardPlanSchema.shape)).toContain("datetime");
  });

  it("requires datetime when the date range is on", () => {
    const on = datedDashboardPlanSchema;
    expect(on.safeParse({ name: "D", panels: [PANEL], variables: [] }).success).toBe(false);
    expect(
      on.safeParse({ name: "D", panels: [PANEL], variables: [], datetime: { value: 30, unit: "days" } }).success,
    ).toBe(true);
    expect(
      on.safeParse({ name: "D", panels: [PANEL], variables: [], datetime: { value: 30, unit: "decades" } }).success,
    ).toBe(false);
  });

  it("survives a plan whose datetime is missing or malformed", () => {
    expect(planWith(undefined)).toBeNull();
    expect(planWith(null)).toBeNull();
    expect(planWith("30 days")).toBeNull();
    expect(planWith({})).toBeNull();
  });

  it("every calendar anchor it can emit is a real preset", () => {
    for (const label of ["Today", "This year", "Last year"]) {
      expect(findPreset(label), label).not.toBeNull();
    }
  });

  it("resolves minutes into a real range on the dashboard", () => {
    const now = new Date("2026-09-01T12:00:00Z");
    expect(minutesRange(360, now).from < minutesRange(360, now).to).toBe(true);
    // Sub-day windows carry a time; day-scale ones are whole days.
    expect(minutesRange(360, now).from).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    expect(minutesRange(43200, now).from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("a stored minutes value drives the dashboard's opening range", () => {
    const v = defaultDatetimeVariable("43200");
    expect(v.type).toBe("daterange");
    expect(v.from < v.to).toBe(true);
  });

  it("still honours a stored preset label", () => {
    const v = defaultDatetimeVariable("Last 7 days");
    expect(v.from < v.to).toBe(true);
  });
});
