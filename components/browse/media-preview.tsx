"use client";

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
        className={className ?? "max-h-40 rounded border object-contain"}
        style={{ borderColor: "var(--input)", background: "var(--muted)" }}
      />
    );
  }
  if (kind === "video") {
    return <video src={value} controls className={className ?? "max-h-40 rounded border"} style={{ borderColor: "var(--input)" }} />;
  }
  return <audio src={value} controls className={className ?? "w-full"} style={{ height: 32 }} />;
}
