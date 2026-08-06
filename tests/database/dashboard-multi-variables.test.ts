import { describe, it, expect } from "vitest";
import {
  ALL_VALUE,
  applySearchParamsToVariables,
  selectedValues,
  substituteVariables,
  withSelection,
  withVariablesInSearchParams,
} from "@/lib/dashboard-variables";
import type { DashboardVariable } from "@/lib/types";

type SelectVariable = Extract<DashboardVariable, { type: "select" }>;

const select = (over: Partial<SelectVariable> = {}): SelectVariable => ({
  name: "status",
  label: "Status",
  type: "select",
  source: { kind: "static", options: [] },
  value: "",
  ...over,
});

describe("multi-value select variables", () => {
  it("reaches SQL as a quoted list, since the panel can only wrap one value", () => {
    const sql = substituteVariables("select * from t where status in (${status})", [
      select({ multi: true, values: ["open", "paid"] }),
    ]);
    expect(sql).toBe("select * from t where status in ('open', 'paid')");
  });

  it("doubles quotes inside a value — these come from data, not from the panel author", () => {
    const sql = substituteVariables("select * from t where name in (${status})", [
      select({ multi: true, values: ["O'Brien"] }),
    ]);
    expect(sql).toBe("select * from t where name in ('O''Brien')");
  });

  it("renders an empty selection as NULL, which is valid and matches nothing", () => {
    // `in ()` is a syntax error in Postgres and MySQL, so the panel would fail
    // rather than show the empty result "nothing selected" implies.
    const sql = substituteVariables("select * from t where status in (${status})", [
      select({ multi: true, values: [] }),
    ]);
    expect(sql).toBe("select * from t where status in (NULL)");
  });

  it("leaves single-select substitution unquoted, as every existing panel expects", () => {
    const sql = substituteVariables("select * from t where status = '${status}'", [select({ value: "open" })]);
    expect(sql).toBe("select * from t where status = 'open'");
  });

  it("round-trips a selection through repeated URL params", () => {
    const variable = select({ multi: true, values: ["a", "b,c"] });
    const params = withVariablesInSearchParams(new URLSearchParams(), [variable]);
    expect(params.getAll("var-status")).toEqual(["a", "b,c"]);

    const [restored] = applySearchParamsToVariables([select({ multi: true })], params);
    // A comma inside a value survives — that's why these are repeated keys
    // rather than one delimited string.
    expect(selectedValues(restored as SelectVariable)).toEqual(["a", "b,c"]);
  });

  it("keeps an optional clause when the variable has a value", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and status in (${status}) ]]", [
      select({ multi: true, values: ["open"] }),
    ]);
    expect(sql).toBe("select * from t where 1 = 1  and status in ('open') ");
  });

  it("drops the whole clause when nothing is selected", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and status in (${status}) ]]", [
      select({ multi: true, values: [] }),
    ]);
    expect(sql).toBe("select * from t where 1 = 1 ");
  });

  it("treats All as no filter, not as every value", () => {
    // The point of All: the clause disappears, rather than expanding into an
    // IN list of every option the source happens to return.
    const sql = substituteVariables("select * from t where 1 = 1 [[ and status in (${status}) ]]", [
      select({ multi: true, includeAll: true, values: [ALL_VALUE] }),
    ]);
    expect(sql).toBe("select * from t where 1 = 1 ");
  });

  it("drops a block if any variable in it is empty", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and a = ${status} and b = ${other} ]]", [
      select({ multi: true, values: ["open"] }),
      select({ name: "other", value: "" }),
    ]);
    expect(sql).toBe("select * from t where 1 = 1 ");
  });

  it("leaves a bracketed clause with no variables alone", () => {
    // Nobody marked it conditional — deleting it would be silently rewriting
    // SQL that happens to contain brackets.
    const sql = substituteVariables("select '[[literal]]' from t", []);
    expect(sql).toBe("select '[[literal]]' from t");
  });

  it("never deletes a block that is really a string literal or a comment", () => {
    const sql = substituteVariables("select '[[ x ]]' as s -- [[ y ]]\nfrom t [[ and z = ${status} ]]", [
      select({ multi: true, values: [] }),
    ]);
    // The literal and the comment keep their brackets; only the real block goes.
    expect(sql).toContain("'[[ x ]]'");
    expect(sql).toContain("-- [[ y ]]");
    expect(sql).toBe("select '[[ x ]]' as s -- [[ y ]]\nfrom t ");
  });

  it("still substitutes variables inside string literals", () => {
    // `like '%${q}%'` is the ordinary way to write a search predicate — block
    // scanning ignores literals, substitution does not.
    const sql = substituteVariables("select * from t where name like '%${status}%'", [select({ value: "ada" })]);
    expect(sql).toBe("select * from t where name like '%ada%'");
  });

  it("leaves bracket syntax that is real SQL alone", () => {
    // DuckDB list literals and Postgres subscripts must survive untouched —
    // this is why the delimiter is doubled.
    const sql = substituteVariables("select [1, 2, 3] as l, tags[1], x::int[] from t", [select({ value: "" })]);
    expect(sql).toBe("select [1, 2, 3] as l, tags[1], x::int[] from t");
  });

  it("substitutes NULL for a bare empty variable, keeping the SQL valid", () => {
    const sql = substituteVariables("select * from t where status = ${status}", [select({ value: "" })]);
    expect(sql).toBe("select * from t where status = NULL");
  });

  it("drops a stale list when a variable is switched back to single-select", () => {
    const single = withSelection(select({ multi: false, values: ["a", "b"] }), ["a", "b"]);
    expect(selectedValues(single)).toEqual(["b"]);
    expect(single.values).toEqual([]);
  });
});
