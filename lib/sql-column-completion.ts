import { syntaxTree } from "@codemirror/language";
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import type { SyntaxNode } from "@lezer/common";

function lastIdentifierText(doc: string, node: SyntaxNode): string {
  if (node.name === "Identifier") return doc.slice(node.from, node.to);
  let last: SyntaxNode | null = null;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "Identifier") last = child;
  }
  return last ? doc.slice(last.from, last.to) : doc.slice(node.from, node.to);
}

function referencedTables(doc: string, top: SyntaxNode): Map<string, string> {
  const refs = new Map<string, string>();
  const cursor = top.cursor();
  do {
    if (cursor.name !== "Keyword") continue;
    const keyword = doc.slice(cursor.from, cursor.to).toLowerCase();
    if (keyword !== "from" && keyword !== "join") continue;
    let node: SyntaxNode | null = cursor.node.nextSibling;
    if (!node || (node.name !== "Identifier" && node.name !== "CompositeIdentifier")) continue;
    const table = lastIdentifierText(doc, node);
    let after: SyntaxNode | null = node.nextSibling;
    if (after?.name === "Keyword" && doc.slice(after.from, after.to).toLowerCase() === "as") {
      after = after.nextSibling;
    }
    const alias = after?.name === "Identifier" ? doc.slice(after.from, after.to) : table;
    refs.set(alias.toLowerCase(), table);
    refs.set(table.toLowerCase(), table);
  } while (cursor.next());
  return refs;
}

export function columnCompletionSource(tablesByName: () => Record<string, readonly Completion[]>): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/\w*/);
    if (!word || (word.from === word.to && !context.explicit)) return null;
    if (context.state.sliceDoc(Math.max(0, word.from - 1), word.from) === ".") return null;

    const tableMap = tablesByName();
    const refs = referencedTables(context.state.doc.toString(), syntaxTree(context.state).topNode);
    if (refs.size === 0) return null;

    const seen = new Set<string>();
    const options: Completion[] = [];
    for (const table of new Set(refs.values())) {
      const columns = tableMap[table] ?? tableMap[table.toLowerCase()];
      if (!columns) continue;
      for (const col of columns) {
        const label = typeof col === "string" ? col : col.label;
        if (seen.has(label)) continue;
        seen.add(label);
        options.push(
          typeof col === "string"
            ? { label: col, type: "property", detail: table }
            : { ...col, detail: col.detail ? `${table} · ${col.detail}` : table },
        );
      }
    }
    if (options.length === 0) return null;
    return { from: word.from, options, validFor: /^\w*$/ };
  };
}
