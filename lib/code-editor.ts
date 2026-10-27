import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { sql, MySQL, PostgreSQL, type SQLConfig, type SQLNamespace } from "@codemirror/lang-sql";
import type { Completion } from "@codemirror/autocomplete";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import type { SqlDialect } from "@/lib/types";
import { columnCompletionSource } from "@/lib/sql-column-completion";

interface JsonOptions {
  allowEmpty?: boolean;
}

export type CodeLanguage = "sql" | "json" | "mongo";

export interface CodeEditorOptions {
  dialect?: SqlDialect;
  schema?: SQLNamespace;
  defaultSchema?: string;
  tables?: Record<string, readonly Completion[]>;
}

const SELECTION = "color-mix(in srgb, var(--primary) 22%, transparent)";
const BRACKET = "color-mix(in srgb, var(--primary) 20%, transparent)";

const theme = EditorView.theme({
  "&": {
    fontFamily: "var(--mono)",
    fontSize: "12.5px",
    color: "var(--foreground)",
    backgroundColor: "transparent",
    height: "100%",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6" },
  ".cm-content": { padding: "8px 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 8px" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--muted-foreground-faint)",
    border: "none",
    paddingLeft: "4px",
  },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--muted) 55%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--muted-foreground)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: SELECTION,
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--primary) 14%, transparent)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: BRACKET,
    outline: "1px solid color-mix(in srgb, var(--primary) 45%, transparent)",
  },
  ".cm-nonmatchingBracket": { color: "var(--destructive)" },
  ".cm-placeholder": { color: "var(--muted-foreground)" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
    color: "var(--muted-foreground)",
    padding: "0 4px",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
    color: "var(--popover-foreground)",
    fontSize: "12px",
  },
  ".cm-tooltip .cm-tooltip-arrow:after": { borderTopColor: "var(--popover)" },
  ".cm-tooltip-autocomplete > ul > li": { fontFamily: "var(--mono)", padding: "2px 6px" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  ".cm-panels": {
    backgroundColor: "var(--card)",
    color: "var(--foreground)",
    borderColor: "var(--border)",
  },
  ".cm-panels input, .cm-panels button": {
    fontFamily: "inherit",
    backgroundColor: "var(--background)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-sm)",
    color: "var(--foreground)",
  },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--warning) 30%, transparent)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--warning) 55%, transparent)" },
  ".cm-lint-marker-error": { color: "var(--destructive)" },
  ".cm-diagnostic-error": { borderLeftColor: "var(--destructive)" },
});

const highlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: "var(--primary)", fontWeight: "600" },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: "var(--primary)", fontWeight: "600" },
  { tag: [t.string, t.special(t.string)], color: "var(--success)" },
  { tag: [t.number, t.bool, t.null], color: "var(--warning)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--destructive)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--muted-foreground-faint)", fontStyle: "italic" },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket, t.brace], color: "var(--muted-foreground)" },
  { tag: t.typeName, color: "var(--info)" },
  { tag: t.variableName, color: "var(--foreground)" },
  { tag: t.invalid, color: "var(--destructive)" },
]);

const staticHighlighter = tagHighlighter([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], class: "token keyword" },
  { tag: [t.propertyName, t.definition(t.propertyName)], class: "token property" },
  { tag: [t.string, t.special(t.string)], class: "token string" },
  { tag: t.number, class: "token number" },
  { tag: t.bool, class: "token boolean" },
  { tag: t.null, class: "token null" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: "token function" },
  { tag: [t.comment, t.lineComment, t.blockComment], class: "token comment" },
  { tag: [t.operator, t.compareOperator, t.arithmeticOperator, t.logicOperator], class: "token operator" },
  { tag: [t.punctuation, t.separator, t.bracket, t.brace, t.paren], class: "token punctuation" },
]);

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

const jsonParseLint = jsonParseLinter();

function jsonLintSourceAllowingEmpty(view: EditorView): Diagnostic[] {
  if (view.state.doc.toString().trim() === "") return [];
  return jsonParseLint(view);
}

export function highlightSql(code: string): string {
  const tree = PostgreSQL.language.parser.parse(code);
  let html = "";
  let pos = 0;
  highlightTree(tree, staticHighlighter, (from, to, classes) => {
    if (from > pos) html += escapeHtml(code.slice(pos, from));
    html += `<span class="${classes}">${escapeHtml(code.slice(from, to))}</span>`;
    pos = to;
  });
  return html + escapeHtml(code.slice(pos));
}

export function codeEditorExtensions(language: CodeLanguage, options: CodeEditorOptions = {}, jsonOptions: JsonOptions = {}): Extension[] {
  const shared = [theme, syntaxHighlighting(highlightStyle), EditorView.lineWrapping];
  if (language === "json") {
    const source = jsonOptions.allowEmpty ? jsonLintSourceAllowingEmpty : jsonParseLint;
    return [...shared, json(), linter(source), lintGutter()];
  }
  if (language === "mongo") return [...shared, json()];
  const sqlConfig: SQLConfig = {
    dialect: options.dialect === "mysql" ? MySQL : PostgreSQL,
    upperCaseKeywords: true,
  };
  if (options.schema !== undefined) {
    sqlConfig.schema = options.schema;
  }
  if (options.defaultSchema !== undefined) {
    sqlConfig.defaultSchema = options.defaultSchema;
  }
  const sqlSupport = sql(sqlConfig);
  if (!options.tables) return [...shared, sqlSupport];
  const tables = options.tables;
  const columnSource = sqlSupport.language.data.of({
    autocomplete: columnCompletionSource(() => tables),
  });
  return [...shared, sqlSupport, columnSource];
}
