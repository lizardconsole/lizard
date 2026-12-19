"use client";

import type { ChildrenProps } from "@/lib/types";
import { PreviewCard, PreviewCardTrigger, PreviewCardPortal, PreviewCardPositioner, PreviewCardPopup } from "@/components/ui/preview-card";
import { DocumentTree } from "./document-tree";

export function isJsonDocument(value: unknown): value is Record<string, unknown> | unknown[] {
  return Array.isArray(value) || (typeof value === "object" && value !== null);
}

interface JsonHoverPreviewProps extends ChildrenProps {
  value: unknown;
}

export function JsonHoverPreview({ value, children }: JsonHoverPreviewProps) {
  if (!isJsonDocument(value)) return children;
  return (
    <PreviewCard>
      <PreviewCardTrigger render={<span className="inline" />}>{children}</PreviewCardTrigger>
      <PreviewCardPortal>
        <PreviewCardPositioner>
          <PreviewCardPopup className="w-[28rem] max-h-80 overflow-auto">
            <div className="font-mono text-[12.5px] leading-5">
              <DocumentTree value={value} expandAll={false} />
            </div>
          </PreviewCardPopup>
        </PreviewCardPositioner>
      </PreviewCardPortal>
    </PreviewCard>
  );
}
