import { describe, it, expect } from "vitest";
import {
  autocompleteSuggestSQL,
  dependentVariableNames,
  missingVariables,
  optionLookupSQL,
  optionParents,
  valueLookupSQL,
  substituteVariables,
  usedVariables,
  variablesProblem,
  variableValues,
  withVariableValues,
} from "@/lib/dashboard-variables";
import type { DashboardVariable } from "@/lib/types";

describe("substituteVariables templates", () => {
  const vars: DashboardVariable[] = [
    { name: "q", label: "Search", type: "text", value: "O'Neil" },
    { name: "region", label: "Region", type: "multiselect", source: { kind: "static", options: [] }, values: ["eu", "us"] },
    { name: "unset", label: "Unset", type: "text", value: "" },
    { name: "datetime", label: "Date range", type: "datetimerange", from: "2026-01-01", to: "2026-01-31" },
  ];

  it("inserts values as they are, so they can be identifiers too", () => {
    const table: DashboardVariable = { name: "table", label: "Table", type: "text", value: "orders" };
    expect(substituteVariables("SELECT * FROM ${table} WHERE name = '${q}'", [...vars, table])).toBe(
      "SELECT * FROM orders WHERE name = 'O'Neil'",
    );
    expect(substituteVariables("WHERE r IN (${region})", vars)).toBe("WHERE r IN (eu,us)");
  });

  it("pipes values through Liquid filters", () => {
    expect(substituteVariables("SELECT ${q | downcase | quote}", vars)).toBe("SELECT 'o''neil'");
    expect(substituteVariables("SELECT '${unset | default: 'all'}'", vars)).toBe("SELECT 'all'");
  });

  it("quotes literals and lists with quote, leaving numbers bare", () => {
    expect(substituteVariables("WHERE r IN (${region | quote})", vars)).toBe("WHERE r IN ('eu', 'us')");
    expect(substituteVariables("WHERE n = ${q | quote}", vars)).toBe("WHERE n = 'O''Neil'");
    expect(substituteVariables("WHERE n = ${q | quote}", vars, "mysql")).toBe("WHERE n = 'O''Neil'");
  });

  it("quotes identifiers with ident", () => {
    expect(substituteVariables("SELECT ${q | ident}", vars)).toBe(`SELECT "O'Neil"`);
    expect(substituteVariables("SELECT ${q | ident}", vars, "mysql")).toBe("SELECT `O'Neil`");
  });

  it("reads date range bounds with .from and .to", () => {
    expect(substituteVariables("'${datetime.from}' AND '${datetime.to}'", vars)).toBe("'2026-01-01 00:00:00' AND '2026-01-31 23:59:59'");
  });

  it("treats [[ ]] and {% if %} the same, including piped variables", () => {
    expect(substituteVariables("SELECT 1 [[ WHERE a = '${unset | upcase}' ]]", vars)).toBe("SELECT 1 ");
    expect(substituteVariables("SELECT 1 [[ WHERE a = ${q | upcase | quote} ]]", vars)).toBe("SELECT 1  WHERE a = 'O''NEIL' ");
    expect(substituteVariables("SELECT 1 {% if unset %} WHERE x {% endif %}", vars)).toBe("SELECT 1 ");
  });

  it("refuses to read files, reach prototypes or use unknown variables and filters", () => {
    expect(() => substituteVariables("{% include '/etc/passwd' %}", vars)).toThrow();
    expect(() => substituteVariables("${q.constructor}", vars)).toThrow();
    expect(() => substituteVariables("${nope}", vars)).toThrow(/nope/);
    expect(() => substituteVariables("${q | nofilter}", vars)).toThrow(/nofilter/);
  });
});

describe("substituteVariables for native MongoDB", () => {
  const statuses: DashboardVariable = {
    name: "statuses",
    label: "Statuses",
    type: "multiselect",
    source: { kind: "static", options: [] },
    values: ["paid", 'say "hi"'],
  };

  it("quotes text values as JavaScript strings instead of SQL", () => {
    const vars: DashboardVariable[] = [{ name: "name", label: "Name", type: "text", value: `O'Brien "\\x"` }];
    expect(substituteVariables("db.u.find({ name: ${name | quote} })", vars, "mongo")).toBe('db.u.find({ name: "O\'Brien \\"\\\\x\\"" })');
  });

  it("renders multi-select values as a JSON list with quote", () => {
    expect(substituteVariables("db.o.find({ status: { $in: [${statuses | quote}] } })", [statuses], "mongo")).toBe(
      'db.o.find({ status: { $in: ["paid", "say \\"hi\\""] } })',
    );
  });

  it("drops an optional block when its variable is empty or All, and keeps it otherwise", () => {
    const script = "db.o.find({ paid: true, [[ status: { $in: [${statuses | quote}] } ]] })";
    expect(substituteVariables(script, [statuses], "mongo")).toBe('db.o.find({ paid: true,  status: { $in: ["paid", "say \\"hi\\""] }  })');
    expect(substituteVariables(script, [{ ...statuses, values: [] }], "mongo")).toBe("db.o.find({ paid: true,  })");
  });

  it("drops an empty autocomplete search block so suggestions start unfiltered", () => {
    const script = 'db.c.find({ [[ name: { $regex: "${q}", $options: "i" } ]] })';
    expect(autocompleteSuggestSQL(script, "", "mongo")).toBe("db.c.find({  })");
    expect(autocompleteSuggestSQL(script, "ada", "mongo")).toBe('db.c.find({  name: { $regex: "ada", $options: "i" }  })');
  });

  it("handles strings with backslash-escaped quotes through {% if %}", () => {
    const vars: DashboardVariable[] = [{ name: "t", label: "T", type: "text", value: "x" }];
    expect(substituteVariables('db.o.find({ {% if t %} a: "\\"]]", b: "${t}" {% endif %} })', vars, "mongo")).toBe(
      'db.o.find({  a: "\\"]]", b: "x"  })',
    );
  });

  it("leaves nested arrays without variables untouched", () => {
    const script = "db.places.find({ loc: { $geoWithin: { $polygon: [[0, 0], [1, 1], [0, 1]] } } })";
    expect(substituteVariables(script, [], "mongo")).toBe(script);
  });
});

describe("autocompleteSuggestSql", () => {
  it("drops an optional block referencing ${q} while the search text is empty", () => {
    const sql = "SELECT id, name FROM customers [[ WHERE name ILIKE '${q}%' ]]";
    expect(autocompleteSuggestSQL(sql, "")).toBe("SELECT id, name FROM customers ");
  });

  it("keeps the block and splices the search text into ${q} once it isn't empty", () => {
    const sql = "SELECT id, name FROM customers [[ WHERE name ILIKE '${q}%' ]]";
    expect(autocompleteSuggestSQL(sql, "ada")).toBe("SELECT id, name FROM customers  WHERE name ILIKE 'ada%' ");
  });

  it("leaves SQL with no [[ ]] block untouched either way", () => {
    const sql = "SELECT id, name FROM customers";
    expect(autocompleteSuggestSQL(sql, "")).toBe(sql);
    expect(autocompleteSuggestSQL(sql, "ada")).toBe(sql);
  });
});

describe("variable values sent by viewers", () => {
  const definitions: DashboardVariable[] = [
    { name: "region", label: "Region", type: "text", value: "eu" },
    { name: "plan", label: "Plan", type: "multiselect", values: [], source: { kind: "static", options: [] } },
    { name: "period", label: "Period", type: "datetimerange", from: "now-7d", to: "now" },
  ];

  it("round-trips only names and values onto the saved definitions", () => {
    const values = variableValues([
      { name: "region", label: "x", type: "text", value: "us" },
      { name: "plan", label: "x", type: "multiselect", values: ["pro", "team"], source: { kind: "static", options: [] } },
      { name: "period", label: "x", type: "daterange", from: "2026-01-01", to: "2026-01-31" },
    ]);
    expect(values).toEqual({ region: "us", plan: ["pro", "team"], period: { from: "2026-01-01", to: "2026-01-31" } });

    const applied = withVariableValues(definitions, values);
    expect(applied[0]).toMatchObject({ label: "Region", value: "us" });
    expect(applied[1]).toMatchObject({ label: "Plan", values: ["pro", "team"] });
    expect(applied[2]).toMatchObject({ label: "Period", type: "datetimerange", from: "2026-01-01", to: "2026-01-31" });
  });

  it("ignores values of the wrong shape and unknown names", () => {
    const applied = withVariableValues(definitions, { region: ["x"], plan: "pro", period: "now", extra: "1" });
    expect(applied).toEqual(definitions);
  });

  it("inserts date-range bounds as timestamps", () => {
    const applied = withVariableValues(definitions, { period: { from: "2026-01-01 09:30", to: "2026-01-31" } });
    expect(substituteVariables("at BETWEEN ${period.from} AND ${period.to}", applied)).toBe(
      "at BETWEEN TIMESTAMP '2026-01-01T09:30:00' AND TIMESTAMP '2026-01-31T23:59:59'",
    );
    expect(substituteVariables("{ $gte: ${period.from} }", applied, "mongo")).toBe('{ $gte: ISODate("2026-01-01T09:30:00") }');
  });

  it("never lets text from a date-range value into the query", () => {
    const applied = withVariableValues(definitions, { period: { from: "x' OR '1'='1", to: "now" } });
    expect(substituteVariables("at >= ${period.from}", applied)).toMatch(/^at >= TIMESTAMP '[\dT:-]+'$/);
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
    source: {
      kind: "query",
      target: "single",
      connections: ["shop"],
      sql: "SELECT city FROM t WHERE country = '${country}'",
      dialect: "postgres",
    },
    value: "Paris",
  };
  const limit: DashboardVariable = { name: "limit", label: "Limit", type: "number", value: "10" };

  function queried(name: string, sql: string): DashboardVariable {
    return {
      name,
      label: name,
      type: "select",
      source: { kind: "query", target: "single", connections: ["shop"], sql, dialect: "postgres" },
      value: "",
    };
  }

  it("accepts a valid chain of dependent variables", () => {
    expect(variablesProblem([country, city, limit])).toBeNull();
  });

  it("rejects a static option with no value", () => {
    const status: DashboardVariable = {
      name: "status",
      label: "Status",
      type: "select",
      source: { kind: "static", options: [{ label: "None", value: "" }] },
      value: "",
    };
    expect(variablesProblem([status])).toMatch(/option with no value/);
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

  it("requires a variable only where a query uses it outside [[ ]] or {% if %}", () => {
    const empty = { ...limit, value: "" };
    expect(missingVariables("SELECT 1 LIMIT ${limit}", [empty]).map((v) => v.name)).toEqual(["limit"]);
    expect(missingVariables("SELECT 1 [[ LIMIT ${limit} ]]", [empty])).toEqual([]);
    expect(missingVariables("SELECT 1 {% if limit %} LIMIT ${limit} {% endif %}", [empty])).toEqual([]);
    expect(missingVariables("SELECT 1 LIMIT ${limit | default: 10}", [limit])).toEqual([]);
  });

  it("lists every missing variable, even after an unknown one", () => {
    const empty = [
      { ...country, value: "" },
      { ...limit, value: "" },
    ];
    const sql = "SELECT ${q} FROM t WHERE c = ${country} LIMIT ${limit}";
    expect(missingVariables(sql, empty).map((v) => v.name)).toEqual(["country", "limit"]);
    expect(() => substituteVariables(sql, empty)).toThrow("first");
  });

  it("links option queries to the variables they reference", () => {
    expect(optionParents(city, [country, city, limit]).map((v) => v.name)).toEqual(["country"]);
    expect([...dependentVariableNames("country", [country, city, limit])]).toEqual(["city"]);
  });

  it("puts numbers into SQL unquoted, and treats a non-number as not set", () => {
    expect(substituteVariables("LIMIT ${limit}", [limit])).toBe("LIMIT 10");
    expect(() => substituteVariables("LIMIT ${limit}", [{ ...limit, value: "1; drop" }])).toThrow("Select Limit first.");
    expect(substituteVariables("x [[ LIMIT ${limit} ]]", [{ ...limit, value: "1; drop" }])).toBe("x ");
    expect(substituteVariables("x [[ LIMIT ${limit} ]]", [{ ...limit, value: "" }])).toBe("x ");
  });

  it("looks a value up by its value column instead of searching labels", () => {
    expect(optionLookupSQL("SELECT id, name FROM courses ORDER BY name;", "id", "86'7", "postgres")).toBe(
      `SELECT * FROM (SELECT id, name FROM courses ORDER BY name) AS option_lookup WHERE CAST("id" AS VARCHAR) = '86''7'`,
    );
    expect(optionLookupSQL("SELECT id FROM t", "id", "1", "mysql")).toBe(
      "SELECT * FROM (SELECT id FROM t) AS option_lookup WHERE CAST(`id` AS CHAR) = '1'",
    );
  });

  it("looks up the selected value through ${value} with the search clause dropped", () => {
    const sql = "SELECT id FROM courses [[WHERE title LIKE ${q | quote}]] [[WHERE id = ${value | quote}]] LIMIT 50";
    expect(valueLookupSQL(sql, "785", "mysql", [])).toBe("SELECT id FROM courses  WHERE id = '785' LIMIT 50");
    expect(autocompleteSuggestSQL(sql, "In", "mysql")).toBe("SELECT id FROM courses WHERE title LIKE 'In'  LIMIT 50");
    expect(valueLookupSQL("SELECT id FROM courses LIMIT 50", "785", "mysql", [])).toBeNull();
  });

  it("fills parent values into autocomplete SQL after the search term", () => {
    expect(autocompleteSuggestSQL("WHERE c = '${country}' AND n LIKE '${q}%'", "pa", "postgres", [{ ...country, value: "FR" }])).toBe(
      "WHERE c = 'FR' AND n LIKE 'pa%'",
    );
  });
});
