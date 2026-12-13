import { describe, it, expect } from "vitest";
import {
  applySearchParamsToVariables,
  substituteVariables,
  withVariablesInSearchParams,
  type MultiselectVariable,
  type SelectVariable,
} from "@/lib/dashboard-variables";

function select(over: Partial<SelectVariable> = {}): SelectVariable {
  return { name: "status", label: "Status", type: "select", source: { kind: "static", options: [] }, value: "", ...over };
}

function multi(over: Partial<MultiselectVariable> = {}): MultiselectVariable {
  return { name: "status", label: "Status", type: "multiselect", source: { kind: "static", options: [] }, values: [], ...over };
}

describe("multi-select variables", () => {
  it("reaches SQL as a quoted list, since the panel can only wrap one value", () => {
    const sql = substituteVariables("select * from t where status in (${status})", [multi({ values: ["open", "paid"] })]);
    expect(sql).toBe("select * from t where status in ('open', 'paid')");
  });

  it("doubles quotes inside a value — these come from data, not from the panel author", () => {
    const sql = substituteVariables("select * from t where name in (${status})", [multi({ values: ["O'Brien"] })]);
    expect(sql).toBe("select * from t where name in ('O''Brien')");
  });

  it("renders an empty selection as NULL, which is valid and matches nothing", () => {
    const sql = substituteVariables("select * from t where status in (${status})", [multi()]);
    expect(sql).toBe("select * from t where status in (NULL)");
  });

  it("leaves single-select substitution unquoted, as every existing panel expects", () => {
    const sql = substituteVariables("select * from t where status = '${status}'", [select({ value: "open" })]);
    expect(sql).toBe("select * from t where status = 'open'");
  });

  it("round-trips a selection through repeated URL params", () => {
    const params = withVariablesInSearchParams(new URLSearchParams(), [multi({ values: ["a", "b,c"] })], [multi()]);
    expect(params.getAll("var-status")).toEqual(["a", "b,c"]);

    const [restored] = applySearchParamsToVariables([multi()], params);
    expect((restored as MultiselectVariable).values).toEqual(["a", "b,c"]);
  });

  it("leaves values that match the saved default out of the URL", () => {
    const params = withVariablesInSearchParams(
      new URLSearchParams("var-status=old&edit=1"),
      [select({ value: "open" })],
      [select({ value: "open" })],
    );
    expect(params.has("var-status")).toBe(false);
    expect(params.get("edit")).toBe("1");
  });

  it("writes a cleared selection whose default had values, so the link restores it empty", () => {
    const params = withVariablesInSearchParams(new URLSearchParams(), [multi()], [multi({ values: ["open"] })]);
    expect(params.getAll("var-status")).toEqual([""]);

    const [restored] = applySearchParamsToVariables([multi({ values: ["open"] })], params);
    expect((restored as MultiselectVariable).values).toEqual([]);
  });

  it("keeps an optional clause when the variable has a value", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and status in (${status}) ]]", [multi({ values: ["open"] })]);
    expect(sql).toBe("select * from t where 1 = 1  and status in ('open') ");
  });

  it("drops the whole clause when nothing is selected", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and status in (${status}) ]]", [multi()]);
    expect(sql).toBe("select * from t where 1 = 1 ");
  });

  it("treats All, which is an empty selection, as no filter rather than every value", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and status in (${status}) ]]", [multi({ includeAll: true })]);
    expect(sql).toBe("select * from t where 1 = 1 ");
  });

  it("drops a block if any variable in it is empty", () => {
    const sql = substituteVariables("select * from t where 1 = 1 [[ and a = ${status} and b = ${other} ]]", [
      multi({ values: ["open"] }),
      select({ name: "other", value: "" }),
    ]);
    expect(sql).toBe("select * from t where 1 = 1 ");
  });

  it("leaves a bracketed clause with no variables alone", () => {
    const sql = substituteVariables("select '[[literal]]' from t", []);
    expect(sql).toBe("select '[[literal]]' from t");
  });

  it("never deletes a block that is really a string literal or a comment", () => {
    const sql = substituteVariables("select '[[ x ]]' as s -- [[ y ]]\nfrom t [[ and z = ${status} ]]", [multi()]);
    expect(sql).toContain("'[[ x ]]'");
    expect(sql).toContain("-- [[ y ]]");
    expect(sql).toBe("select '[[ x ]]' as s -- [[ y ]]\nfrom t ");
  });

  it("still substitutes variables inside string literals", () => {
    const sql = substituteVariables("select * from t where name like '%${status}%'", [select({ value: "ada" })]);
    expect(sql).toBe("select * from t where name like '%ada%'");
  });

  it("leaves bracket syntax that is real SQL alone", () => {
    const sql = substituteVariables("select [1, 2, 3] as l, tags[1], x::int[] from t", [select({ value: "" })]);
    expect(sql).toBe("select [1, 2, 3] as l, tags[1], x::int[] from t");
  });

  it("substitutes NULL for a bare empty variable, keeping the SQL valid", () => {
    const sql = substituteVariables("select * from t where status = ${status}", [select({ value: "" })]);
    expect(sql).toBe("select * from t where status = NULL");
  });
});
