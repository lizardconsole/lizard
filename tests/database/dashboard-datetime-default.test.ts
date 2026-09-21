import { describe, it, expect } from "vitest";
import { subDays, subMinutes, subMonths, subYears, startOfYear, endOfYear, format } from "date-fns";

const { parseDashboardPlan, dashboardPlanSchema, datedDashboardPlanSchema } =
  await import("@/app/api/ai/dashboard/plan-schema");
const { defaultDatetimeVariable } = await import("@/lib/dashboard-variables");
const { detectDatetimeDefaultChange } = await import("@/app/(app)/dashboards/[id]/edit-session");
const {
  DATETIME_UNITS,
  DATE_PRESETS,
  TIME_PRESETS,
  DEFAULT_PRESET,
  presetForRange,
  resolvePreset,
  sameRange,
  timeRangeLabel,
} = await import("@/lib/date-presets");
const { datetimeRangeSchema } = await import("@/lib/schemas/dashboard");

const PANEL = {
  title: "Orders",
  chartType: "bar",
  target: "single",
  connections: ["orders_service"],
  sql: "SELECT status, count(*) AS n FROM orders GROUP BY 1",
  dialect: "postgres",
  xField: "status",
  yFields: ["n"],
  w: 6,
  h: 6,
};

const NOW = new Date("2026-09-01T12:00:00Z");

function rangeFor(value: unknown, unit: unknown) {
  return parseDashboardPlan({ name: "D", panels: [PANEL], variables: [], datetime: { value, unit } }).plan
    .datetimeDefault;
}

function planWith(datetime: unknown) {
  return parseDashboardPlan({ name: "D", panels: [PANEL], variables: [], datetime }).plan.datetimeDefault;
}

describe("what the AI's value+unit normalises to", () => {
  it("keeps a rolling window as the value and unit it named", () => {
    expect(rangeFor(30, "days")).toEqual({ value: 30, unit: "days" });
    expect(rangeFor(6, "hours")).toEqual({ value: 6, unit: "hours" });
    expect(rangeFor(2, "weeks")).toEqual({ value: 2, unit: "weeks" });
    expect(rangeFor(1, "years")).toEqual({ value: 1, unit: "years" });
  });

  it("accepts singular, mixed-case and spaced units", () => {
    expect(rangeFor(1, "hour")).toEqual({ value: 1, unit: "hours" });
    expect(rangeFor(7, "Days")).toEqual({ value: 7, unit: "days" });
    expect(rangeFor(3, " MONTHS ")).toEqual({ value: 3, unit: "months" });
    expect(rangeFor(null, "This-Year")).toEqual({ value: null, unit: "this_year" });
    expect(rangeFor(99, "this year")).toEqual({ value: null, unit: "this_year" });
  });

  it("drops the value for a calendar anchor, which re-anchors rather than spanning a length", () => {
    for (const unit of ["today", "this_year", "last_year"]) {
      expect(rangeFor(42, unit), unit).toEqual({ value: null, unit });
    }
  });

  it("degrades junk to no default instead of failing the run", () => {
    expect(rangeFor(30, "fortnights")).toBeNull();
    expect(rangeFor(30, null)).toBeNull();
    expect(rangeFor(null, "days")).toBeNull();
    expect(rangeFor(0, "days")).toBeNull();
    expect(rangeFor(-5, "days")).toBeNull();
    expect(rangeFor("thirty", "days")).toBeNull();
    expect(rangeFor(30, "constructor")).toBeNull();
  });

  it("survives a plan whose datetime is missing or malformed", () => {
    for (const bad of [undefined, null, "30 days", {}]) {
      expect(planWith(bad), String(bad)).toBeNull();
    }
  });

  it("resolves every unit the enum lets the model emit", () => {
    for (const unit of DATETIME_UNITS) {
      expect(presetForRange(rangeFor(3, unit)), unit).not.toBeNull();
    }
  });
});

describe("the quick-pick list the deriving rewrite has to reproduce", () => {
  it("still offers exactly the same day-granularity labels", () => {
    expect(DATE_PRESETS.map((p) => p.label)).toEqual([
      "Today",
      "Last 2 days",
      "Last 7 days",
      "Last 14 days",
      "Last 30 days",
      "Last 90 days",
      "Last 3 months",
      "Last 6 months",
      "Last 12 months",
      "This year",
      "Last year",
    ]);
  });

  it("still offers exactly the same time-granularity labels", () => {
    expect(TIME_PRESETS.map((p) => p.label)).toEqual([
      "Last 5 minutes",
      "Last 15 minutes",
      "Last 30 minutes",
      "Last 1 hour",
      "Last 3 hours",
      "Last 6 hours",
      "Last 12 hours",
      "Last 24 hours",
      "Last 2 days",
      "Last 7 days",
      "Last 14 days",
      "Last 30 days",
      "Last 90 days",
      "Last 3 months",
      "Last 6 months",
      "Last 12 months",
      "This year",
      "Last year",
    ]);
  });

  it("still resolves each one to the range it always did", () => {
    const day = (d: Date) => format(d, "yyyy-MM-dd");
    const min = (d: Date) => format(d, "yyyy-MM-dd HH:mm");
    const by = (label: string) =>
      resolvePreset(
        TIME_PRESETS.find((p) => p.label === label)!,
        NOW,
      );
    expect(by("Last 15 minutes")).toEqual({ from: min(subMinutes(NOW, 15)), to: min(NOW) });
    expect(by("Last 1 hour")).toEqual({ from: min(subMinutes(NOW, 60)), to: min(NOW) });
    expect(by("Last 24 hours")).toEqual({ from: min(subMinutes(NOW, 1440)), to: min(NOW) });
    expect(by("Last 7 days")).toEqual({ from: day(subDays(NOW, 6)), to: day(NOW) });
    expect(by("Last 90 days")).toEqual({ from: day(subDays(NOW, 89)), to: day(NOW) });
    expect(by("Last 6 months")).toEqual({ from: day(subMonths(NOW, 6)), to: day(NOW) });
    expect(by("This year")).toEqual({ from: day(startOfYear(NOW)), to: day(NOW) });
    expect(by("Last year")).toEqual({
      from: day(startOfYear(subYears(NOW, 1))),
      to: day(endOfYear(subYears(NOW, 1))),
    });
    expect(
      resolvePreset(
        DATE_PRESETS.find((p) => p.label === "Today")!,
        NOW,
      ),
    ).toEqual({
      from: day(NOW),
      to: day(NOW),
    });
  });

  it("only carries a time on the sub-day picks", () => {
    for (const p of TIME_PRESETS) {
      expect(p.subDay ?? false, p.label).toBe(p.range.unit === "minutes" || p.range.unit === "hours");
    }
  });
});

describe("turning a stored range back into a preset", () => {
  it("reuses the quick pick when the range is one of them", () => {
    expect(presetForRange({ value: 30, unit: "days" })).toBe(TIME_PRESETS.find((p) => p.label === "Last 30 days"));
    expect(presetForRange({ value: 24, unit: "hours" })?.label).toBe("Last 24 hours");
    expect(presetForRange({ value: null, unit: "this_year" })?.label).toBe("This year");
  });

  it("synthesises a labelled preset for a range no quick pick covers", () => {
    expect(presetForRange({ value: 45, unit: "days" })?.label).toBe("Last 45 days");
    expect(presetForRange({ value: 90, unit: "minutes" })?.label).toBe("Last 90 minutes");
    expect(TIME_PRESETS.some((p) => p.label === "Last 45 days")).toBe(false);
  });

  it("clamps an absurd window rather than trusting it", () => {
    expect(presetForRange({ value: 500, unit: "years" })?.range).toEqual({ value: 5, unit: "years" });
  });

  it("rejects a range that means nothing", () => {
    expect(presetForRange(null)).toBeNull();
    expect(presetForRange(undefined)).toBeNull();
    expect(presetForRange({ value: 0, unit: "days" })).toBeNull();
    expect(presetForRange({ value: null, unit: "days" })).toBeNull();
  });

  it("keeps a 24-hour window at 24 hours instead of widening to two days", () => {
    const day = presetForRange({ value: 24, unit: "hours" })!;
    expect(day.subDay).toBe(true);
    expect(resolvePreset(day, NOW).from).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });

  it("counts a day-granular window inclusively, like the matching quick pick", () => {
    expect(resolvePreset(presetForRange({ value: 7, unit: "days" })!, NOW)).toEqual({
      from: format(subDays(NOW, 6), "yyyy-MM-dd"),
      to: format(NOW, "yyyy-MM-dd"),
    });
  });

  it("treats calendar units as equal regardless of value", () => {
    expect(sameRange({ value: null, unit: "this_year" }, { value: 9, unit: "this_year" })).toBe(true);
    expect(sameRange({ value: 7, unit: "days" }, { value: 8, unit: "days" })).toBe(false);
  });
});

describe("what the dashboard opens on", () => {
  it("uses the stored range", () => {
    const v = defaultDatetimeVariable({ value: 30, unit: "days" });
    expect(v.type).toBe("daterange");
    expect(v).toMatchObject({ from: "now-30d", to: "now" });
  });

  it("falls back to exactly the range its default label promises", () => {
    expect(DEFAULT_PRESET.label).toBe("Last 7 days");
    expect(defaultDatetimeVariable(undefined)).toMatchObject({ from: "now-7d", to: "now" });
  });
});

describe("stored dashboard time ranges", () => {
  it("shows relative date math as a human label", () => {
    expect(timeRangeLabel({ from: "now-7d", to: "now" })).toBe("Last 7 days");
    expect(timeRangeLabel({ from: "now-90m", to: "now" })).toBe("Last 90 minutes");
    expect(timeRangeLabel({ from: "2026-08-01", to: "2026-08-31" })).toBeNull();
  });

  it("normalizes legacy relative defaults without changing absolute defaults", () => {
    expect(datetimeRangeSchema.parse({ value: 30, unit: "days" })).toEqual({ from: "now-30d", to: "now" });
    expect(datetimeRangeSchema.parse({ from: "2026-08-01", to: "2026-08-31" })).toEqual({
      from: "2026-08-01",
      to: "2026-08-31",
    });
  });

  it("rejects malformed legacy rolling defaults", () => {
    for (const value of [null, 0, -1, 1.5]) {
      expect(datetimeRangeSchema.safeParse({ value, unit: "days" }).success, String(value)).toBe(false);
    }
    expect(datetimeRangeSchema.parse({ value: 9, unit: "this_year" })).toEqual({ from: "now/y", to: "now" });
  });
});

describe("saving an edited dashboard datetime default", () => {
  it("persists a changed preset", () => {
    const range = { value: 30, unit: "days" } as const;
    const datetime = defaultDatetimeVariable(range);

    expect(detectDatetimeDefaultChange(datetime, { value: 7, unit: "days" })).toEqual({
      from: "now-30d",
      to: "now",
    });
  });

  it("does not dirty the dashboard when the preset is already the default", () => {
    const range = { value: 30, unit: "days" } as const;
    const datetime = defaultDatetimeVariable(range);

    expect(detectDatetimeDefaultChange(datetime, range)).toBeNull();
  });

  it("persists an absolute custom range as absolute bounds", () => {
    const datetime = {
      ...defaultDatetimeVariable(),
      from: "2024-01-01",
      to: "2024-01-31",
      includeTime: false,
    };

    expect(detectDatetimeDefaultChange(datetime, { value: 7, unit: "days" })).toEqual({
      from: "2024-01-01",
      to: "2024-01-31",
    });
  });
});

describe("the plan schema the model is handed", () => {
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
});
