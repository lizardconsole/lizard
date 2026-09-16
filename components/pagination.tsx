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
  total: number;
  onChange: (page: number) => void;
  className?: string;
  siblings?: number;
}

function range(start: number, end: number): number[] {
  const length = end - start + 1;
  return length > 0 ? Array.from({ length }, (_, i) => start + i) : [];
}

function pageRange(page: number, pageCount: number, siblingCount: number, boundaryCount = 1): (number | "ellipsis")[] {
  const startPages = range(1, Math.min(boundaryCount, pageCount));
  const endPages = range(Math.max(pageCount - boundaryCount + 1, boundaryCount + 1), pageCount);

  const siblingsStart = Math.max(
    Math.min(page - siblingCount, pageCount - boundaryCount - siblingCount * 2 - 1),
    boundaryCount + 2,
  );
  const siblingsEnd = Math.min(
    Math.max(page + siblingCount, boundaryCount + siblingCount * 2 + 2),
    endPages[0] !== undefined ? endPages[0] - 2 : pageCount - 1,
  );

  return [
    ...startPages,
    ...(siblingsStart > boundaryCount + 2
      ? (["ellipsis"] as const)
      : boundaryCount + 1 < pageCount - boundaryCount
        ? [boundaryCount + 1]
        : []),
    ...range(siblingsStart, siblingsEnd),
    ...(siblingsEnd < pageCount - boundaryCount - 1
      ? (["ellipsis"] as const)
      : pageCount - boundaryCount > boundaryCount
        ? [pageCount - boundaryCount]
        : []),
    ...endPages,
  ];
}

export function Pagination({
  page,
  total: pageCount,
  onChange: onPageChange,
  className,
  siblings: siblingCount = 1,
}: PaginationProps) {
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
              <PaginationLink
                href="#"
                aria-label={`Page ${p}`}
                isActive={p === page}
                onClick={go(p)}
                className="w-auto min-w-8 px-1.5"
              >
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
    total: number | null | undefined;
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
          <Pagination page={page + 1} total={pageCount} onChange={(p) => onChange(p - 1)} className="mx-0 w-fit" />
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
