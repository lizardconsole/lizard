"use client";

import type { ChildrenProps } from "@/lib/types";
import { useState, type MouseEvent } from "react";
import { Maximize2 } from "lucide-react";
import { PreviewCard, PreviewCardTrigger, PreviewCardPortal, PreviewCardPositioner, PreviewCardPopup } from "@/components/ui/preview-card";
import { DocumentTree } from "./document-tree";
import { JSONDocumentDialog } from "./json-document-dialog";

export function isJSONDocument(value: unknown): value is Record<string, unknown> | unknown[] {
  return Array.isArray(value) || (typeof value === "object" && value !== null);
}

function stopRowClick(e: MouseEvent) {
  e.stopPropagation();
}

interface JsonHoverPreviewProps extends ChildrenProps {
  value: unknown;
  title: string;
}

export function JSONHoverPreview({ value, title, children }: JsonHoverPreviewProps) {
  const [expanded, setExpanded] = useState(false);
  if (!isJSONDocument(value)) return children;
  return (
    <>
      <PreviewCard>
        <PreviewCardTrigger render={<span className="inline" />}>{children}</PreviewCardTrigger>
        <PreviewCardPortal>
          <PreviewCardPositioner>
            <PreviewCardPopup className="relative w-md max-h-80 overflow-auto" onClick={stopRowClick}>
              <button
                type="button"
                aria-label="Expand"
                className="absolute right-2 top-2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                onClick={() => setExpanded(true)}
              >
                <Maximize2 className="size-3.5" />
              </button>
              <div className="font-mono text-[12.5px] leading-5 pr-6">
                <DocumentTree value={value} expandAll={false} />
              </div>
            </PreviewCardPopup>
          </PreviewCardPositioner>
        </PreviewCardPortal>
      </PreviewCard>
      {expanded && (
        <span onClick={stopRowClick}>
          <JSONDocumentDialog title={title} value={value} open onOpenChange={setExpanded} />
        </span>
      )}
    </>
  );
}
