import { describe, it, expect } from "vitest";
import {
  autocompleteSuggestSql,
  dependentVariableNames,
  missingVariables,
  optionLookupSql,
  optionParents,
  substituteVariables,
  usedVariables,
  variablesProblem,
  variableValues,
  withVariableValues,
} from "@/lib/dashboard-variables";
import type { DashboardVariable } from "@/lib/types";

describe("substituteVariables for native MongoDB", () => {
  const statuses: DashboardVariable = {
    name: "statuses",
    label: "Statuses",
    type: "multiselect",
    source: { kind: "static", options: [] },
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
    { name: "plan", label: "Plan", type: "multiselect", values: [], source: { kind: "static", options: [] } },
    { name: "period", label: "Period", type: "daterange", from: "now-7d", to: "now", includeTime: true },
  ];

  it("round-trips only names and values onto the saved definitions", () => {
    const values = variableValues([
      { name: "region", label: "x", type: "text", value: "us" },
      { name: "plan", label: "x", type: "multiselect", values: ["pro", "team"], source: { kind: "static", options: [] } },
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

describe("required, dependent and number variables", () => {
  const country: DashboardVariable = {
    name: "country",
    label: "Country",
    type: "select",
    source: { kind: "static", options: [] },
    value: "",
  };
  const city: DashboardVariable = {
    name: "city",
    label: "City",
    type: "select",
    source: { kind: "query", target: "single", connections: ["shop"], sql: "SELECT city FROM t WHERE country = '${country}'", dialect: "postgres" },
    value: "Paris",
    allowEmpty: true,
  };
  const limit: DashboardVariable = { name: "limit", label: "Limit", type: "number", value: "10" };

  function queried(name: string, sql: string): DashboardVariable {
    return {
      name,
      label: name,
      type: "select",
      source: { kind: "query", target: "single", connections: ["shop"], sql, dialect: "postgres" },
      value: "",
      allowEmpty: true,
    };
  }

  it("accepts a valid chain of dependent variables", () => {
    expect(variablesProblem([country, city, limit])).toBeNull();
  });

  it("rejects duplicate and built-in names", () => {
    expect(variablesProblem([country, { ...limit, name: "country" }])).toMatch(/Two variables are named “country”/);
    expect(variablesProblem([{ ...limit, name: "q" }])).toMatch(/built-in/);
    expect(variablesProblem([{ ...limit, name: "datetime" }])).toMatch(/built-in/);
  });

  it("rejects an option query that uses its own variable", () => {
    expect(variablesProblem([queried("a", "SELECT x WHERE y = '${a}'")])).toMatch(/uses \$\{a\} itself/);
  });

  it("rejects option queries that wait on each other", () => {
    const a = queried("a", "SELECT x WHERE y = '${b}'");
    const b = queried("b", "SELECT x WHERE y = '${c}'");
    const c = queried("c", "SELECT x WHERE y = '${a}'");
    expect(variablesProblem([a, b, c])).toBe("Option queries wait on each other in a loop: a → b → c → a.");
  });

  it("finds only the variables a query uses", () => {
    expect(usedVariables("SELECT 1 LIMIT ${limit}", [country, city, limit]).map((v) => v.name)).toEqual(["limit"]);
  });

  it("treats single selects, autocompletes and numbers as required unless empty is allowed", () => {
    expect(missingVariables([country, city]).map((v) => v.name)).toEqual(["country"]);
    expect(missingVariables([{ ...limit, value: "" }]).map((v) => v.name)).toEqual(["limit"]);
    expect(missingVariables([{ name: "c", label: "C", type: "multiselect", source: country.source, values: [] }])).toEqual([]);
  });

  it("links option queries to the variables they reference", () => {
    expect(optionParents(city, [country, city, limit]).map((v) => v.name)).toEqual(["country"]);
    expect([...dependentVariableNames("country", [country, city, limit])]).toEqual(["city"]);
  });

  it("puts numbers into SQL unquoted, and NULL when not a number", () => {
    expect(substituteVariables("LIMIT ${limit}", [limit])).toBe("LIMIT 10");
    expect(substituteVariables("LIMIT ${limit}", [{ ...limit, value: "1; drop" }])).toBe("LIMIT NULL");
    expect(substituteVariables("x [[ LIMIT ${limit} ]]", [{ ...limit, value: "" }])).toBe("x ");
  });

  it("looks a value up by its value column instead of searching labels", () => {
    expect(optionLookupSql("SELECT id, name FROM courses ORDER BY name;", "id", "86'7", "postgres")).toBe(
      `SELECT * FROM (SELECT id, name FROM courses ORDER BY name) AS option_lookup WHERE CAST("id" AS VARCHAR) = '86''7'`,
    );
    expect(optionLookupSql("SELECT id FROM t", "id", "1", "mysql")).toBe(
      "SELECT * FROM (SELECT id FROM t) AS option_lookup WHERE CAST(`id` AS CHAR) = '1'",
    );
  });

  it("fills parent values into autocomplete SQL after the search term", () => {
    expect(autocompleteSuggestSql("WHERE c = '${country}' AND n LIKE '${q}%'", "pa", "postgres", [{ ...country, value: "FR" }])).toBe(
      "WHERE c = 'FR' AND n LIKE 'pa%'",
    );
  });
});
