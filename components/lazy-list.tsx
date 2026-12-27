"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useContainerWidth } from "react-grid-layout";

const OVERSCAN = 8;

export interface LazyListProps {
  count: number;
  estimateHeight: number;
  gap: number;
  minColumnWidth?: number;
  render(index: number): ReactNode;
}

function scrollParent(element: HTMLElement | null): HTMLElement | null {
  let parent = element?.parentElement ?? null;
  while (parent) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
    parent = parent.parentElement;
  }
  return null;
}

function columnCount(width: number, gap: number, minColumnWidth: number | undefined): number {
  if (!minColumnWidth) return 1;
  return Math.max(1, Math.floor((width + gap) / (minColumnWidth + gap)));
}

export function LazyList({ count, estimateHeight, gap, minColumnWidth, render }: LazyListProps) {
  const { width, containerRef } = useContainerWidth();
  const [scrollMargin, setScrollMargin] = useState(0);
  const columns = columnCount(width, gap, minColumnWidth);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const scroller = scrollParent(container);
    if (!container || !scroller) return;
    const top = container.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    setScrollMargin(Math.round(top + scroller.scrollTop));
  });

  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement>({
    count,
    getScrollElement: () => scrollParent(containerRef.current),
    estimateSize: () => estimateHeight,
    lanes: columns,
    laneAssignmentMode: "measured",
    gap,
    scrollMargin,
    overscan: OVERSCAN,
  });

  return (
    <div ref={containerRef} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((item) => (
        <div
          key={item.key}
          ref={virtualizer.measureElement}
          data-index={item.index}
          className="absolute top-0"
          style={{
            left: `calc((100% + ${gap}px) * ${item.lane / columns})`,
            width: `calc((100% + ${gap}px) / ${columns} - ${gap}px)`,
            transform: `translateY(${item.start - scrollMargin}px)`,
          }}
        >
          {render(item.index)}
        </div>
      ))}
    </div>
  );
}
