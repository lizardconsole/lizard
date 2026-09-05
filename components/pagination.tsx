"use client";

import {
  Pagination as PaginationRoot,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { cn } from "@/lib/utils";

interface PaginationProps {
  // 1-indexed, matching how page numbers are shown.
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  className?: string;
  // Pages kept visible on either side of the current one before collapsing
  // the rest into an ellipsis.
  siblingCount?: number;
}

function pageRange(page: number, pageCount: number, siblingCount: number): (number | "ellipsis")[] {
  // First, last, current, its siblings, and the two ellipses that could
  // separate them — below this count every page fits, no collapsing needed.
  const totalVisible = siblingCount * 2 + 5;
  if (pageCount <= totalVisible) return Array.from({ length: pageCount }, (_, i) => i + 1);

  const left = Math.max(page - siblingCount, 1);
  const right = Math.min(page + siblingCount, pageCount);
  const showLeftEllipsis = left > 2;
  const showRightEllipsis = right < pageCount - 1;

  const range: (number | "ellipsis")[] = [1];
  if (showLeftEllipsis) range.push("ellipsis");
  for (let i = left; i <= right; i++) if (i !== 1 && i !== pageCount) range.push(i);
  if (showRightEllipsis) range.push("ellipsis");
  range.push(pageCount);
  return range;
}

// Numbered pagination built on the shadcn ui/pagination primitives — those
// are pure layout (an <a>-based link, prev/next, ellipsis), so the actual
// page-number windowing lives here, and every link is a callback instead of
// an href since these lists are client-state pages, not routed ones.
export function Pagination({ page, pageCount, onPageChange, className, siblingCount = 1 }: PaginationProps) {
  if (pageCount <= 1) return null;
  const pages = pageRange(page, pageCount, siblingCount);
  const go = (p: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    onPageChange(p);
  };

  return (
    <PaginationRoot className={cn("mx-0 w-fit", className)}>
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious
            href="#"
            text=""
            aria-disabled={page <= 1}
            className={page <= 1 ? "pointer-events-none opacity-50" : undefined}
            onClick={go(page - 1)}
          />
        </PaginationItem>
        {pages.map((p, i) =>
          p === "ellipsis" ? (
            <PaginationItem key={`ellipsis-${i}`}>
              <PaginationEllipsis />
            </PaginationItem>
          ) : (
            <PaginationItem key={p}>
              <PaginationLink href="#" aria-label={`Page ${p}`} isActive={p === page} onClick={go(p)}>
                {p}
              </PaginationLink>
            </PaginationItem>
          ),
        )}
        <PaginationItem>
          <PaginationNext
            href="#"
            text=""
            aria-disabled={page >= pageCount}
            className={page >= pageCount ? "pointer-events-none opacity-50" : undefined}
            onClick={go(page + 1)}
          />
        </PaginationItem>
      </PaginationContent>
    </PaginationRoot>
  );
}
