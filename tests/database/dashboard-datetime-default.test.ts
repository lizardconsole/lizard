import { describe, it, expect } from "vitest";

const { parseDashboardPlan, dashboardPlanSchema, datedDashboardPlanSchema } =
  await import("@/app/api/ai/dashboard/plan-schema");
const { DATETIME_UNITS } = await import("@/app/api/ai/dashboard/datetime-default");
const { defaultDatetimeVariable } = await import("@/lib/dashboard-variables");
const { findPreset, resolveStoredPreset, resolvePreset, TIME_PRESETS } = await import("@/lib/date-presets");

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
    const sixHours = resolvePreset(resolveStoredPreset("360")!, now);
    const thirtyDays = resolvePreset(resolveStoredPreset("43200")!, now);
    expect(sixHours.from < sixHours.to).toBe(true);
    expect(sixHours.from).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    expect(thirtyDays.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("keeps a 24-hour window at 24 hours instead of widening to two days", () => {
    const now = new Date("2026-09-01T12:00:00Z");
    const day = resolveStoredPreset("1440")!;
    expect(day.subDay).toBe(true);
    expect(resolvePreset(day, now).from).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    expect(resolvePreset(day, now)).toEqual(resolvePreset(findPreset("Last 24 hours")!, now));
  });

  it("counts a day-granular window inclusively, like the matching preset", () => {
    const now = new Date("2026-09-01T12:00:00Z");
    for (const [minutes, label] of [
      ["10080", "Last 7 days"],
      ["43200", "Last 30 days"],
    ] as const) {
      expect(resolvePreset(resolveStoredPreset(minutes)!, now), label).toEqual(resolvePreset(findPreset(label)!, now));
    }
  });

  it("labels an AI range so settings can show what the dashboard opens on", () => {
    expect(resolveStoredPreset("43200")?.label).toBe("Last 30 days");
    expect(resolveStoredPreset("1440")?.label).toBe("Last 24 hours");
    expect(resolveStoredPreset("60")?.label).toBe("Last 1 hour");
    expect(resolveStoredPreset("90")?.label).toBe("Last 90 minutes");
    expect(resolveStoredPreset("64800")?.label).toBe("Last 45 days");
    expect(resolveStoredPreset("This year")?.label).toBe("This year");
    expect(resolveStoredPreset(undefined)).toBeNull();
    expect(resolveStoredPreset("")).toBeNull();
    expect(resolveStoredPreset("nonsense")).toBeNull();
  });

  it("reuses an existing preset label when the AI range coincides with one", () => {
    const labels = new Set(TIME_PRESETS.map((p) => p.label));
    expect(labels.has(resolveStoredPreset("43200")!.label)).toBe(true);
    expect(labels.has(resolveStoredPreset("64800")!.label)).toBe(false);
  });

  it("falls back to exactly the range its default label promises", () => {
    const now = new Date("2026-09-01T12:00:00Z");
    expect(resolvePreset(findPreset("Last 7 days")!, now)).toEqual(resolvePreset(resolveStoredPreset("10080")!, now));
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
