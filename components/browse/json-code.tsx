"use client";

import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";

const JSON_EXTENSIONS = [json(), EditorView.lineWrapping];

export interface JSONCodeProps {
  value: string;
  lineNumbers?: boolean;
  className?: string;
}

export function JSONCode({ value, lineNumbers = false, className }: JSONCodeProps) {
  return (
    <CodeMirror
      value={value}
      extensions={JSON_EXTENSIONS}
      readOnly
      theme="none"
      className={className}
      basicSetup={{ lineNumbers, foldGutter: lineNumbers, highlightActiveLine: false, highlightActiveLineGutter: false }}
    />
  );
}
