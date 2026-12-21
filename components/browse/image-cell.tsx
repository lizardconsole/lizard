"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

const HOVER_DELAY = 200;

export interface ImageCellProps {
  value: unknown;
}

export function ImageCell({ value }: ImageCellProps) {
  const src = String(value ?? "");
  const [broken, setBroken] = useState(false);

  if (!src) return null;

  return (
    <Popover>
      <PopoverTrigger openOnHover delay={HOVER_DELAY} nativeButton={false} render={<span className="block truncate" />}>
        {src}
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-auto max-w-sm p-1.5">
        {broken ? (
          <div className="flex items-center gap-2 px-2 py-1.5 text-[12px] text-muted-foreground">
            <ImageOff className="size-4" /> Image couldn&apos;t be loaded
          </div>
        ) : (
          <a href={src} target="_blank" rel="noopener noreferrer" title="Open full image" onClick={(e) => e.stopPropagation()}>
            <img src={src} alt="" onError={() => setBroken(true)} className="max-h-80 max-w-full cursor-zoom-in rounded object-contain" />
          </a>
        )}
      </PopoverContent>
    </Popover>
  );
}
