import { describe, it, expect } from "vitest";
import { substituteVariables, withDatetimeInSearchParams } from "@/lib/dashboard-variables";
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
  it("expands a bare start date to the first instant of that day", () => {
    const sql = substituteVariables("select * from t where a >= '${datetime.from}'", [
      range("2026-08-02", "2026-08-04"),
    ]);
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
  it("keeps a bare date bare in the URL", () => {
    const params = withDatetimeInSearchParams(new URLSearchParams(), range("2026-08-02", "2026-08-04"));
    expect(params.get("from")).toBe("2026-08-02");
    expect(params.get("to")).toBe("2026-08-04");
  });

  it("keeps a time when one was chosen", () => {
    const params = withDatetimeInSearchParams(new URLSearchParams(), range("2026-08-02 09:15", "2026-08-04 17:45"));
    expect(params.get("from")).toBe("2026-08-02 09:15");
    expect(params.get("to")).toBe("2026-08-04 17:45");
  });
});
