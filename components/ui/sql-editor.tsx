"use client";

import { useMemo, type ReactNode } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { formatDialect, postgresql, mysql, duckdb } from "sql-formatter";

import { WandSparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { codeEditorExtensions, highlightSql, type CodeEditorOptions, type CodeLanguage } from "@/lib/code-editor";

const SQL_FORMATTER_DIALECTS = { postgres: postgresql, mysql, duckdb } as const;

const BLOCK_OPEN_PLACEHOLDER = "__lizard_block_open__";
const BLOCK_CLOSE_PLACEHOLDER = "__lizard_block_close__";

interface FormatButtonProps {
  title: string;
  disabled: boolean;
  onClick(): void;
}

function FormatButton({ title, disabled, onClick }: FormatButtonProps) {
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

interface EditorWithFormatProps {
  button: ReactNode;
  className?: string | undefined;
  children: ReactNode;
}

function EditorWithFormat({ button, className, children }: EditorWithFormatProps) {
  return (
    <div className={cn("relative", className)}>
      {children}
      {button}
    </div>
  );
}

interface CodeEditorProps extends CodeEditorOptions {
  value: string;
  onChange(code: string): void;
  language: CodeLanguage;
  placeholder?: string | undefined;
  minRows?: number | undefined;
  className?: string | undefined;
  style?: React.CSSProperties | undefined;
  autoFocus?: boolean | undefined;
  allowEmpty?: boolean | undefined;
}

function CodeEditor({
  value,
  onChange,
  language,
  placeholder = "",
  minRows = 4,
  className,
  style,
  autoFocus = false,
  allowEmpty = false,
  ...options
}: CodeEditorProps) {
  const { dialect, schema, defaultSchema } = options;
  const extensions = useMemo(
    () => codeEditorExtensions(language, options, { allowEmpty }),
    [language, dialect, schema, defaultSchema, allowEmpty],
  );

  return (
    <div
      className={cn(
        "w-full resize-y overflow-y-auto scrollbar-thin rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
        className,
      )}
      style={{ minHeight: minRows * 20 + 20, maxHeight: "50vh", ...style }}
    >
      <CodeMirror
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        extensions={extensions}
        theme="none"
        height="100%"
        autoFocus={autoFocus}
        basicSetup={{ highlightActiveLine: false, highlightActiveLineGutter: false }}
      />
    </div>
  );
}

export type SqlEditorProps = Omit<CodeEditorProps, "language" | "onChange"> & {
  onChange(sql: string): void;
  containerClassName?: string | undefined;
  style?: React.CSSProperties | undefined;
};

export function SqlEditor({ value, onChange, containerClassName, style, ...rest }: SqlEditorProps) {
  const trimmed = value.trim();

  const format = () => {
    if (trimmed === "") return;
    try {
      const protectedSql = value.replaceAll("[[", BLOCK_OPEN_PLACEHOLDER).replaceAll("]]", BLOCK_CLOSE_PLACEHOLDER);
      const formatted = formatDialect(protectedSql, { dialect: SQL_FORMATTER_DIALECTS[rest.dialect ?? "postgres"] });
      onChange(formatted.replaceAll(BLOCK_OPEN_PLACEHOLDER, "[[").replaceAll(BLOCK_CLOSE_PLACEHOLDER, "]]"));
    } catch {}
  };

  return (
    <EditorWithFormat
      className={containerClassName}
      button={<FormatButton title="Format SQL" disabled={trimmed === ""} onClick={format} />}
    >
      <CodeEditor value={value} onChange={onChange} language="sql" style={style} {...rest} />
    </EditorWithFormat>
  );
}

interface SqlCodeProps {
  sql: string;
  className?: string;
  singleLine?: boolean;
}

export function SqlCode({ sql, className, singleLine }: SqlCodeProps) {
  return (
    <pre
      className={cn("code-highlight code", singleLine ? "truncate" : "whitespace-pre-wrap", className)}
      dangerouslySetInnerHTML={{ __html: highlightSql(sql) }}
    />
  );
}

export type JsonEditorProps = Omit<CodeEditorProps, "language" | "onChange" | keyof CodeEditorOptions> & {
  onChange(json: string): void;
  containerClassName?: string | undefined;
};

export function JsonEditor({ value, onChange, containerClassName, ...rest }: JsonEditorProps) {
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
      className={containerClassName}
      button={<FormatButton title="Format JSON" disabled={!valid || trimmed === ""} onClick={format} />}
    >
      <CodeEditor value={value} onChange={onChange} language="json" {...rest} />
    </EditorWithFormat>
  );
}

export type MongoEditorProps = Omit<CodeEditorProps, "language" | "onChange" | keyof CodeEditorOptions> & {
  onChange(script: string): void;
  containerClassName?: string | undefined;
};

export function MongoEditor({ containerClassName, ...rest }: MongoEditorProps) {
  return (
    <div className={containerClassName}>
      <CodeEditor language="mongo" {...rest} />
    </div>
  );
}
