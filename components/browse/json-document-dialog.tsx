"use client";

import { useState } from "react";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { Dialog } from "@/components/dialog";
import { Button } from "@/components/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { CopyButton } from "@/components/copy-button";
import { DocumentTree } from "./document-tree";
import { JSONCode } from "./json-code";

export interface JSONDocumentDialogProps {
  title: string;
  value: unknown;
  open: boolean;
  onOpenChange(open: boolean): void;
}

export function JSONDocumentDialog({ title, value, open, onOpenChange }: JSONDocumentDialogProps) {
  const [raw, setRaw] = useState(false);
  const [expandAll, setExpandAll] = useState(true);
  const [treeVersion, setTreeVersion] = useState(0);
  const pretty = JSON.stringify(value, null, 2);

  function toggleExpandAll() {
    setExpandAll(!expandAll);
    setTreeVersion((v) => v + 1);
    setRaw(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      resizable
      width="min(90vw, 1100px)"
      height="min(60vh, 640px)"
      title={
        <span className="flex items-center gap-2">
          {title}
          <span className="tag code" style={{ fontSize: 10 }}>
            json
          </span>
        </span>
      }
      footer={
        <ButtonGroup>
          <CopyButton text={pretty} />
          <Button variant="secondary" size="sm" onClick={toggleExpandAll}>
            {expandAll ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}
            {expandAll ? "Collapse all" : "Expand all"}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setRaw((r) => !r)}>
            {raw ? "Show structured" : "Show raw JSON"}
          </Button>
        </ButtonGroup>
      }
    >
      {raw ? (
        <JSONCode value={pretty} lineNumbers />
      ) : (
        <div className="font-mono text-[12.5px]">
          <DocumentTree key={treeVersion} value={value} expandAll={expandAll} />
        </div>
      )}
    </Dialog>
  );
}
