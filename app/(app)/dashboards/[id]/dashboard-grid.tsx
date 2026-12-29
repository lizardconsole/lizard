"use client";

import type { DashboardRow, PanelLayoutItem } from "@/lib/types";
import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { GridLayout, useContainerWidth, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { DASHBOARD_GRID_COLUMNS, MIN_PANEL_HEIGHT } from "@/lib/dashboard-layout";
import { rowLayoutId } from "@/lib/dashboard-rows";
import { cn } from "@/lib/utils";

const ROW_HEIGHT_PX = 40;

const STACKED_BELOW_PX = 768;

const PRINT_PAGE_WIDTH_PX = 980;

const PRINT_GRID_CLASS =
  "print:w-(--print-width) print:[zoom:var(--print-zoom)] print:[&_.react-grid-layout]:grid! print:[&_.react-grid-layout]:h-auto! print:[&_.react-grid-layout]:grid-cols-12 print:[&_.react-grid-layout]:auto-rows-[40px] print:[&_.react-grid-layout]:gap-2";

const PRINT_ITEM_CLASS =
  "print:relative! print:inset-auto! print:transform-none! print:w-auto! print:h-auto! print:break-inside-avoid print:[grid-column:var(--print-col)/span_var(--print-span)] print:[grid-row:var(--print-row)/span_var(--print-rows)]";

interface GridItem {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  node: ReactNode;
}

export interface DashboardGridProps<T extends PanelLayoutItem> {
  rows: DashboardRow[];
  panels: T[];
  editable: boolean;
  renderRow(row: DashboardRow): ReactNode;
  renderPanel(panel: T): ReactNode;
  onLayoutChange(layout: Layout): void;
}

export function DashboardGrid<T extends PanelLayoutItem>({
  rows,
  panels,
  editable,
  renderRow,
  renderPanel,
  onLayoutChange,
}: DashboardGridProps<T>) {
  const { width, mounted, containerRef } = useContainerWidth({ measureBeforeMount: true });
  const [placed, setPlaced] = useState<Layout>([]);
  const placedSignature = useRef("");

  const layout = useMemo<Layout>(
    () => [
      ...panels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 1, minH: MIN_PANEL_HEIGHT })),
      ...rows.map((r) => ({
        i: rowLayoutId(r.id),
        x: 0,
        y: r.y,
        w: DASHBOARD_GRID_COLUMNS,
        h: 1,
        minW: DASHBOARD_GRID_COLUMNS,
        maxW: DASHBOARD_GRID_COLUMNS,
        minH: 1,
        maxH: 1,
        isResizable: false,
      })),
    ],
    [panels, rows],
  );

  const items: GridItem[] = [
    ...rows.map((r) => ({ key: rowLayoutId(r.id), x: 0, y: r.y, w: DASHBOARD_GRID_COLUMNS, h: 1, node: renderRow(r) })),
    ...panels.map((p) => ({ key: p.id, x: p.x, y: p.y, w: p.w, h: p.h, node: renderPanel(p) })),
  ].sort((a, b) => a.y - b.y || a.x - b.x);

  const placedById = new Map(placed.map((l) => [l.i, l]));

  function printPlacement(item: GridItem): CSSProperties {
    const at = placedById.get(item.key) ?? item;
    return { "--print-col": at.x + 1, "--print-span": at.w, "--print-row": at.y + 1, "--print-rows": at.h } as CSSProperties;
  }

  function handleLayoutChange(next: Layout) {
    const signature = next.map((l) => `${l.i}:${l.x},${l.y},${l.w},${l.h}`).join("|");
    if (signature !== placedSignature.current) {
      placedSignature.current = signature;
      setPlaced(next);
    }
    onLayoutChange(next);
  }

  function renderItems() {
    if (!mounted) return null;
    if (width < STACKED_BELOW_PX) {
      return (
        <div className="space-y-2">
          {items.map((item) => (
            <div key={item.key} className="print:break-inside-avoid" style={{ height: item.h * ROW_HEIGHT_PX }}>
              {item.node}
            </div>
          ))}
        </div>
      );
    }
    return (
      <GridLayout
        width={width}
        layout={layout}
        gridConfig={{ cols: DASHBOARD_GRID_COLUMNS, rowHeight: ROW_HEIGHT_PX, margin: [8, 8], containerPadding: [0, 0] }}
        dragConfig={{ enabled: editable, handle: ".drag-handle" }}
        resizeConfig={{ enabled: editable }}
        onLayoutChange={handleLayoutChange}
      >
        {items.map((item) => (
          <div key={item.key} className={PRINT_ITEM_CLASS} style={printPlacement(item)}>
            {item.node}
          </div>
        ))}
      </GridLayout>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(!editable && "rgl-view", PRINT_GRID_CLASS)}
      style={{ "--print-width": `${width}px`, "--print-zoom": Math.min(1, PRINT_PAGE_WIDTH_PX / Math.max(width, 1)) } as CSSProperties}
    >
      {renderItems()}
    </div>
  );
}
