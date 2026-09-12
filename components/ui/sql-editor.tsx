"use client";

import { useMemo, type ReactNode } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { formatDialect, postgresql, mysql, duckdb } from "sql-formatter";

import { WandSparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { codeEditorExtensions, highlightSql, type CodeEditorOptions, type CodeLanguage } from "@/lib/code-editor";

const SQL_FORMATTER_DIALECTS = { postgres: postgresql, mysql, duckdb } as const;

function FormatButton({ title, disabled, onClick }: { title: string; disabled: boolean; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className="absolute top-1 right-1"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
    >
      <WandSparkles />
    </Button>
  );
}

function EditorWithFormat({ button, children }: { button: ReactNode; children: ReactNode }) {
  return (
    <div className="relative">
      {children}
      {button}
    </div>
  );
}

function CodeEditor({
  value,
  onChange,
  language,
  placeholder,
  minRows = 4,
  className,
  dialect,
  schema,
  defaultSchema,
}: {
  value: string;
  onChange: (code: string) => void;
  language: CodeLanguage;
  placeholder?: string;
  minRows?: number;
  className?: string;
} & CodeEditorOptions) {
  const extensions = useMemo(
    () => codeEditorExtensions(language, { dialect, schema, defaultSchema }),
    [language, dialect, schema, defaultSchema],
  );

  return (
    <div
      className={cn(
        "w-full resize-y overflow-y-auto scrollbar-thin rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
        className,
      )}
      style={{ minHeight: minRows * 20 + 20, maxHeight: "50vh" }}
    >
      <CodeMirror
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        extensions={extensions}
        theme="none"
        height="100%"
        basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false }}
      />
    </div>
  );
}

export function SqlEditor({
  value,
  onChange,
  placeholder,
  minRows = 4,
  className,
  dialect,
  schema,
  defaultSchema,
}: {
  value: string;
  onChange: (sql: string) => void;
  placeholder?: string;
  minRows?: number;
  className?: string;
} & CodeEditorOptions) {
  const trimmed = value.trim();

  const format = () => {
    if (trimmed === "") return;
    try {
      onChange(formatDialect(value, { dialect: SQL_FORMATTER_DIALECTS[dialect ?? "postgres"] }));
    } catch {
      // leave the editor untouched if it doesn't parse
    }
  };

  return (
    <EditorWithFormat button={<FormatButton title="Format SQL" disabled={trimmed === ""} onClick={format} />}>
      <CodeEditor
        value={value}
        onChange={onChange}
        language="sql"
        placeholder={placeholder}
        minRows={minRows}
        className={className}
        dialect={dialect}
        schema={schema}
        defaultSchema={defaultSchema}
      />
    </EditorWithFormat>
  );
}

export function SqlCode({
  sql,
  className,
  singleLine,
}: {
  sql: string;
  className?: string;
  // Renders as one truncated, ellipsized line instead of the default
  // wrapped multi-line view — for a collapsed preview. Implemented by
  // swapping the whitespace class rather than layering `truncate` on top of
  // the default `whitespace-pre-wrap`: tailwind-merge doesn't treat those as
  // conflicting (both would stay in the class list), leaving which one wins
  // up to Tailwind's generated stylesheet order rather than intent. Only
  // ever emitting one of them sidesteps that ambiguity entirely.
  singleLine?: boolean;
}) {
  return (
    <pre
      className={cn("code-highlight code", singleLine ? "truncate" : "whitespace-pre-wrap", className)}
      // highlightSql escapes the input; the only HTML here is its own token
      // <span>s.
      dangerouslySetInnerHTML={{ __html: highlightSql(sql) }}
    />
  );
}

export function JsonEditor({
  value,
  onChange,
  placeholder,
  minRows = 4,
  className,
}: {
  value: string;
  onChange: (json: string) => void;
  placeholder?: string;
  minRows?: number;
  className?: string;
}) {
  const trimmed = value.trim();
  let valid = true;
  if (trimmed !== "") {
    try {
      JSON.parse(trimmed);
    } catch {
      valid = false;
    }
  }

  const format = () => {
    if (!valid || trimmed === "") return;
    onChange(JSON.stringify(JSON.parse(trimmed), null, 2));
  };

  return (
    <EditorWithFormat
      button={<FormatButton title="Format JSON" disabled={!valid || trimmed === ""} onClick={format} />}
    >
      <CodeEditor
        value={value}
        onChange={onChange}
        language="json"
        placeholder={placeholder}
        minRows={minRows}
        className={className}
      />
    </EditorWithFormat>
  );
}
