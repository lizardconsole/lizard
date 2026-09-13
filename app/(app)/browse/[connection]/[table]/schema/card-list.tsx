"use client";

import { DndContext, closestCenter, type DragEndEvent, type SensorDescriptor, type SensorOptions } from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { FilterInput, FILTER_THRESHOLD } from "./filter-input";

interface CardGridProps {
  children: React.ReactNode;
}

export function CardGrid({ children }: CardGridProps) {
  return <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3 *:min-w-0">{children}</div>;
}

interface CardListProps {
  count: number;
  noun: string;
  search: string;
  onSearch: (next: string) => void;
  toolbar?: React.ReactNode;
  empty?: React.ReactNode;
  children: React.ReactNode;
}

export function CardList({ count, noun, search, onSearch, toolbar, empty, children }: CardListProps) {
  const showFilter = count > FILTER_THRESHOLD;
  return (
    <div>
      {(showFilter || toolbar) && (
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          {showFilter ? (
            <FilterInput
              value={search}
              onChange={onSearch}
              placeholder={`Filter ${count} ${noun}…`}
              className="w-full max-w-64"
            />
          ) : (
            <span />
          )}
          {toolbar}
        </div>
      )}
      {empty ?? <CardGrid>{children}</CardGrid>}
    </div>
  );
}

interface NoMatchProps {
  noun: string;
  query: string;
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div
      className="rounded-lg border border-dashed px-4 py-6 flex flex-col items-center text-center gap-1.5"
      style={{ borderColor: "var(--border)" }}
    >
      <Icon className="size-4" style={{ color: "var(--muted-foreground-faint)" }} />
      <p className="text-[13px] font-medium">{title}</p>
      {description && (
        <p className="text-[12px] max-w-md" style={{ color: "var(--muted-foreground)" }}>
          {description}
        </p>
      )}
      {action && <div className="mt-1.5">{action}</div>}
    </div>
  );
}

export function NoMatch({ noun, query }: NoMatchProps) {
  return (
    <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
      No {noun} match &ldquo;{query.trim()}&rdquo;.
    </p>
  );
}

interface SortableCardsProps {
  items: string[];
  sensors: SensorDescriptor<SensorOptions>[];
  onDragEnd: (event: DragEndEvent) => void;
  children: React.ReactNode;
}

export function SortableCards({ items, sensors, onDragEnd, children }: SortableCardsProps) {
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items} strategy={rectSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

interface SortableCardProps {
  id: string;
  children: (handle: React.ReactNode) => React.ReactNode;
}

export function SortableCard({ id, children }: SortableCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });

  const handle = (
    <button
      ref={setActivatorNodeRef}
      type="button"
      className="shrink-0 cursor-grab active:cursor-grabbing touch-none rounded p-0.5 hover:bg-muted"
      style={{ color: "var(--muted-foreground-faint)" }}
      title="Drag to reorder"
      aria-label={`Reorder ${id}`}
      {...attributes}
      {...listeners}
    >
      <GripVertical className="size-3.5" />
    </button>
  );

  return (
    <Card
      ref={setNodeRef}
      size="sm"
      className="px-3 py-2.5 gap-2"
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        zIndex: isDragging ? 1 : undefined,
        boxShadow: isDragging ? "0 8px 24px rgb(0 0 0 / 0.18)" : undefined,
      }}
    >
      {children(handle)}
    </Card>
  );
}
