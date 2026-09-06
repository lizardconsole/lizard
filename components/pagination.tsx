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
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PaginationProps {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  className?: string;
  siblingCount?: number;
}

function pageRange(page: number, pageCount: number, siblingCount: number): (number | "ellipsis")[] {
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
export function Pagination({ page, pageCount, onChange: onPageChange, className, siblingCount = 1 }: PaginationProps) {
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
            className={page >= pageCount ? "pointer-events-none " : undefined}
            onClick={go(page + 1)}
          />
        </PaginationItem>
      </PaginationContent>
    </PaginationRoot>
  );
}

export namespace Pagination {
  export interface SimpleProps {
    page: number;
    hasMore: boolean;
    onChange: (page: number) => void;
    total?: number | null;
    pageSize?: number;
    suffix?: React.ReactNode;
    className?: string;
    children?: React.ReactNode;
  }

  export function Simple({ page, hasMore, onChange, total, pageSize, suffix, className, children }: SimpleProps) {
    const pageCount = total != null && pageSize ? Math.max(1, Math.ceil(total / pageSize)) : null;

    return (
      <div
        className={cn("flex items-center gap-3 text-[13px]", className)}
        style={{ color: "var(--muted-foreground)" }}
      >
        {pageCount && pageCount > 1 ? (
          <Pagination page={page + 1} pageCount={pageCount} onChange={(p) => onChange(p - 1)} className="mx-0 w-fit" />
        ) : (
          <>
            <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}>
              ← Prev
            </Button>
            <span>Page {page + 1}</span>
          </>
        )}
        {suffix}
        {!pageCount || pageCount <= 1 ? (
          <Button variant="secondary" size="sm" disabled={!hasMore} onClick={() => onChange(page + 1)}>
            Next →
          </Button>
        ) : null}
        {children && (
          <>
            <span className="flex-1" />
            {children}
          </>
        )}
      </div>
    );
  }
}
