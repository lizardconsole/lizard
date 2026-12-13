import { describe, it, expect } from "vitest";
import { ALL_VALUE, autocompleteSuggestSql, substituteVariables, variableValues, withVariableValues } from "@/lib/dashboard-variables";
import type { DashboardVariable } from "@/lib/types";

describe("substituteVariables for native MongoDB", () => {
  const statuses: DashboardVariable = {
    name: "statuses",
    label: "Statuses",
    type: "select",
    source: { kind: "static", options: [] },
    value: "",
    multi: true,
    values: ["paid", 'say "hi"'],
  };

  it("escapes text values for JavaScript strings instead of SQL", () => {
    const vars: DashboardVariable[] = [{ name: "name", label: "Name", type: "text", value: `O'Brien "\\x"` }];
    expect(substituteVariables('db.u.find({ name: "${name}" })', vars, "mongo")).toBe('db.u.find({ name: "O\\\'Brien \\"\\\\x\\"" })');
  });

  it("renders multi-select values as a JSON list", () => {
    expect(substituteVariables("db.o.find({ status: { $in: [${statuses}] } })", [statuses], "mongo")).toBe(
      'db.o.find({ status: { $in: ["paid", "say \\"hi\\""] } })',
    );
  });

  it("drops an optional block when its variable is empty or All, and keeps it otherwise", () => {
    const script = "db.o.find({ paid: true, [[ status: { $in: [${statuses}] } ]] })";
    expect(substituteVariables(script, [statuses], "mongo")).toBe('db.o.find({ paid: true,  status: { $in: ["paid", "say \\"hi\\""] }  })');
    expect(substituteVariables(script, [{ ...statuses, values: [] }], "mongo")).toBe("db.o.find({ paid: true,  })");
    expect(substituteVariables(script, [{ ...statuses, values: [ALL_VALUE] }], "mongo")).toBe("db.o.find({ paid: true,  })");
  });

  it("drops an empty autocomplete search block so suggestions start unfiltered", () => {
    const script = 'db.c.find({ [[ name: { $regex: "${q}", $options: "i" } ]] })';
    expect(autocompleteSuggestSql(script, "", "mongo")).toBe("db.c.find({  })");
    expect(autocompleteSuggestSql(script, "ada", "mongo")).toBe('db.c.find({  name: { $regex: "ada", $options: "i" }  })');
  });

  it("does not end a block at ]] inside a backslash-escaped string", () => {
    const vars: DashboardVariable[] = [{ name: "t", label: "T", type: "text", value: "x" }];
    expect(substituteVariables('db.o.find({ [[ a: "\\"]]", b: "${t}" ]] })', vars, "mongo")).toBe('db.o.find({  a: "\\"]]", b: "x"  })');
  });

  it("leaves nested arrays without variables untouched", () => {
    const script = "db.places.find({ loc: { $geoWithin: { $polygon: [[0, 0], [1, 1], [0, 1]] } } })";
    expect(substituteVariables(script, [], "mongo")).toBe(script);
  });
});

describe("autocompleteSuggestSql", () => {
  it("drops an optional block referencing ${q} while the search text is empty", () => {
    const sql = "SELECT id, name FROM customers [[ WHERE name ILIKE '${q}%' ]]";
    expect(autocompleteSuggestSql(sql, "")).toBe("SELECT id, name FROM customers ");
  });

  it("keeps the block and splices the search text into ${q} once it isn't empty", () => {
    const sql = "SELECT id, name FROM customers [[ WHERE name ILIKE '${q}%' ]]";
    expect(autocompleteSuggestSql(sql, "ada")).toBe("SELECT id, name FROM customers  WHERE name ILIKE 'ada%' ");
  });

  it("leaves SQL with no [[ ]] block untouched either way", () => {
    const sql = "SELECT id, name FROM customers";
    expect(autocompleteSuggestSql(sql, "")).toBe(sql);
    expect(autocompleteSuggestSql(sql, "ada")).toBe(sql);
  });
});

describe("variable values sent by viewers", () => {
  const definitions: DashboardVariable[] = [
    { name: "region", label: "Region", type: "text", value: "eu" },
    {
      name: "plan",
      label: "Plan",
      type: "select",
      multi: true,
      value: "",
      values: [],
      source: { kind: "static", options: [] },
    },
    { name: "period", label: "Period", type: "daterange", from: "now-7d", to: "now", includeTime: true },
  ];

  it("round-trips only names and values onto the saved definitions", () => {
    const values = variableValues([
      { name: "region", label: "x", type: "text", value: "us" },
      {
        name: "plan",
        label: "x",
        type: "select",
        multi: true,
        value: "pro",
        values: ["pro", "team"],
        source: { kind: "static", options: [] },
      },
      { name: "period", label: "x", type: "daterange", from: "2026-01-01", to: "2026-01-31", includeTime: false },
    ]);
    expect(values).toEqual({ region: "us", plan: ["pro", "team"], period: { from: "2026-01-01", to: "2026-01-31" } });

    const applied = withVariableValues(definitions, values);
    expect(applied[0]).toMatchObject({ label: "Region", value: "us" });
    expect(applied[1]).toMatchObject({ label: "Plan", values: ["pro", "team"] });
    expect(applied[2]).toMatchObject({ label: "Period", from: "2026-01-01", to: "2026-01-31", includeTime: true });
  });

  it("ignores values of the wrong shape and unknown names", () => {
    const applied = withVariableValues(definitions, { region: ["x"], plan: "pro", period: "now", extra: "1" });
    expect(applied).toEqual(definitions);
  });

  it("escapes date-range values like any other string", () => {
    const sql = substituteVariables(
      "SELECT * FROM t WHERE at >= '${period.from}'",
      withVariableValues(definitions, { period: { from: "x' OR '1'='1", to: "now" } }),
    );
    expect(sql).toBe("SELECT * FROM t WHERE at >= 'x'' OR ''1''=''1'");
  });
});
