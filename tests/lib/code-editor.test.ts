import { describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { codeEditorExtensions } from "@/lib/code-editor";

function stateFor(language: "sql" | "json", doc: string) {
  return EditorState.create({ doc, extensions: codeEditorExtensions(language) });
}

function hasParseError(state: EditorState): boolean {
  let found = false;
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.type.isError) found = true;
    },
  });
  return found;
}

describe("codeEditorExtensions", () => {
  it("builds a usable state for both languages", () => {
    expect(stateFor("sql", "select 1").doc.toString()).toBe("select 1");
    expect(stateFor("json", "{}").doc.toString()).toBe("{}");
  });

  it("parses json well enough to tell a broken document from a valid one", () => {
    expect(hasParseError(stateFor("json", '{ "a": 1 }'))).toBe(false);
    expect(hasParseError(stateFor("json", '{ "a": }'))).toBe(true);
  });

  it("gives json more extensions than sql, for the linter and its gutter", () => {
    expect(codeEditorExtensions("json").length).toBeGreaterThan(codeEditorExtensions("sql").length);
  });
});
