import { describe, it, expect } from "vitest";
import { substituteVariables, withDatetimeInSearchParams } from "@/lib/dashboard-variables";
import { resolveTimeRange, toCalendarTimeRange } from "@/lib/date-presets";
import type { DashboardVariable } from "@/lib/types";

type DateRangeVariable = Extract<DashboardVariable, { type: "daterange" }>;

const range = (from: string, to: string): DateRangeVariable => ({
  name: "datetime",
  label: "Date range",
  type: "daterange",
  from,
  to,
  includeTime: true,
});

describe("date-range substitution", () => {
  it("resolves an unrounded relative range to exact timestamps", () => {
    expect(resolveTimeRange({ from: "now-7d", to: "now" }, new Date("2026-09-21T12:30:00"))).toEqual({
      from: "2026-09-14 12:30",
      to: "2026-09-21 12:30",
    });
  });

  it("keeps calendar-rounded relative bounds at day granularity", () => {
    expect(resolveTimeRange({ from: "now/d", to: "now" }, new Date("2026-09-21T12:30:00"))).toEqual({
      from: "2026-09-21",
      to: "2026-09-21 12:30",
    });
  });

  it("keeps date-only presets inclusive and calendar bounded", () => {
    const stored = toCalendarTimeRange({ value: 7, unit: "days" });
    expect(stored).toEqual({ from: "now-6d/d", to: "now/d" });
    expect(resolveTimeRange(stored, new Date("2026-09-21T12:30:00"))).toEqual({
      from: "2026-09-15",
      to: "2026-09-21",
    });
  });

  it("expands a bare start date to the first instant of that day", () => {
    const sql = substituteVariables("select * from t where a >= '${datetime.from}'", [range("2026-08-02", "2026-08-04")]);
    expect(sql).toBe("select * from t where a >= '2026-08-02 00:00:00'");
  });

  it("expands a bare end date to the last instant of that day", () => {
    const sql = substituteVariables("select * from t where a <= '${datetime.to}'", [range("2026-08-02", "2026-08-04")]);
    expect(sql).toBe("select * from t where a <= '2026-08-04 23:59:59'");
  });

  it("leaves a bound that already carries a time alone", () => {
    const sql = substituteVariables("${datetime.from} ${datetime.to}", [range("2026-08-02 09:15", "2026-08-04 17:45")]);
    expect(sql).toBe("2026-08-02 09:15 2026-08-04 17:45");
  });

  it("expands each bound independently", () => {
    const sql = substituteVariables("${datetime.from} ${datetime.to}", [range("2026-08-02 09:15", "2026-08-04")]);
    expect(sql).toBe("2026-08-02 09:15 2026-08-04 23:59:59");
  });

  it("still leaves unknown tokens untouched", () => {
    expect(substituteVariables("${nope.from}", [range("2026-08-02", "2026-08-04")])).toBe("${nope.from}");
  });
});

describe("date-range URL params", () => {
  const defaultRange = range("now-7d", "now");

  it("keeps a bare date bare in the URL", () => {
    const params = withDatetimeInSearchParams(new URLSearchParams(), range("2026-08-02", "2026-08-04"), defaultRange);
    expect(params.get("from")).toBe("2026-08-02");
    expect(params.get("to")).toBe("2026-08-04");
  });

  it("keeps a time when one was chosen", () => {
    const params = withDatetimeInSearchParams(new URLSearchParams(), range("2026-08-02 09:15", "2026-08-04 17:45"), defaultRange);
    expect(params.get("from")).toBe("2026-08-02 09:15");
    expect(params.get("to")).toBe("2026-08-04 17:45");
  });

  it("drops the range from the URL when it's back to the dashboard default", () => {
    const params = withDatetimeInSearchParams(new URLSearchParams("from=2026-08-02&to=2026-08-04"), range("now-7d", "now"), defaultRange);
    expect(params.has("from")).toBe(false);
    expect(params.has("to")).toBe(false);
  });
});
