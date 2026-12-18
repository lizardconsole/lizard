"use client";

import { cn } from "@/lib/utils";

export type MediaKind = "image" | "video" | "audio";

interface MediaPreviewProps {
  kind: MediaKind;
  value: string;
  className?: string;
}

export function MediaPreview({ kind, value, className }: MediaPreviewProps) {
  if (!value) return null;
  if (kind === "image") {
    return (
      <img
        src={value}
        alt=""
        className={cn(className ?? "max-h-40 rounded border object-contain", "border-input bg-muted")}
      />
    );
  }
  if (kind === "video") {
    return <video src={value} controls className={cn(className ?? "max-h-40 rounded border", "border-input")} />;
  }
  return <audio src={value} controls className={className ?? "w-full"} style={{ height: 32 }} />;
}
