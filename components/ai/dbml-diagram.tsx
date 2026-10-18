"use client";

import "@xyflow/react/dist/style.css";
import { useCallback, useMemo, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  getBezierPath,
  type Node,
  type Edge,
  type NodeProps,
  type EdgeProps,
  useReactFlow,
} from "@xyflow/react";
import { Search, X, Copy, Check, Focus, Layers, Key, Database, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { layoutDbmlGraph, DBML_NODE_WIDTH, type DbmlDiagramGraph, type DbmlTable } from "@/lib/dbml-diagram-graph";

const EMPTY_GRAPH: DbmlDiagramGraph = { tables: [], relationships: [], stats: { tableCount: 0, fieldCount: 0, relationshipCount: 0 } };

function getTypeColor(typeStr: string): string {
  const t = typeStr.toLowerCase();
  if (
    t.includes("int") ||
    t.includes("serial") ||
    t.includes("number") ||
    t.includes("numeric") ||
    t.includes("float") ||
    t.includes("double") ||
    t.includes("decimal")
  ) {
    return "text-cyan-600 dark:text-cyan-400 bg-cyan-500/10";
  }
  if (t.includes("char") || t.includes("text") || t.includes("string") || t.includes("uuid")) {
    return "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10";
  }
  if (t.includes("bool")) {
    return "text-purple-600 dark:text-purple-400 bg-purple-500/10";
  }
  if (t.includes("time") || t.includes("date")) {
    return "text-amber-600 dark:text-amber-400 bg-amber-500/10";
  }
  if (t.includes("json")) {
    return "text-pink-600 dark:text-pink-400 bg-pink-500/10";
  }
  return "text-blue-600 dark:text-blue-400 bg-blue-500/10";
}

interface TableNodeData {
  table: DbmlTable;
  searchQuery: string;
  expanded: boolean;
  highlightedFieldId: string | null;
  highlightedEdges: Set<string>;
  onToggleExpand(): void;
  onFieldHover(fieldId: string | null): void;
  [key: string]: unknown;
}

function DbmlTableNode({ data }: NodeProps<Node<TableNodeData>>) {
  const { table, searchQuery, expanded, highlightedFieldId, onToggleExpand, onFieldHover } = data;
  const q = searchQuery.toLowerCase().trim();

  const isTableMatch = q && (table.name.toLowerCase().includes(q) || table.schema.toLowerCase().includes(q));
  const visibleFields = expanded ? table.fields : table.fields.slice(0, 8);
  const hiddenCount = table.fields.length - visibleFields.length;

  return (
    <div
      className={cn(
        "rounded-xl border shadow-lg overflow-hidden transition-all duration-200 bg-card",
        isTableMatch
          ? "ring-2 ring-primary ring-offset-2 ring-offset-background border-primary"
          : "border-border/80 hover:border-primary/50",
      )}
      style={{
        width: DBML_NODE_WIDTH,
        backgroundColor: "var(--card)",
      }}
    >
      {/* Accent Header Bar */}
      <div
        className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-border/60"
        style={{
          borderTop: `3px solid ${table.headerColor}`,
          background: "linear-gradient(180deg, var(--muted)/40 0%, transparent 100%)",
        }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="text-[10px] font-mono px-1.5 py-0.5 rounded uppercase tracking-wider font-semibold opacity-70"
              style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
            >
              {table.schema}
            </span>
            <span className="font-bold text-[13px] text-foreground truncate" title={table.name}>
              {table.name}
            </span>
          </div>
          {table.note && (
            <p className="text-[10.5px] truncate mt-0.5" style={{ color: "var(--muted-foreground-faint)" }} title={table.note}>
              {table.note}
            </p>
          )}
        </div>
        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full border border-border/50 text-muted-foreground shrink-0">
          {table.fields.length} cols
        </span>
      </div>

      {/* Fields List */}
      <div className="divide-y divide-border/20 text-[11.5px] font-mono">
        {visibleFields.map((field) => {
          const fieldDomId = `${table.id}.${field.name}`;
          const isFieldMatch = q && field.name.toLowerCase().includes(q);
          const isHighlighted = highlightedFieldId === fieldDomId;

          return (
            <div
              key={field.name}
              id={fieldDomId}
              onMouseEnter={() => onFieldHover(fieldDomId)}
              onMouseLeave={() => onFieldHover(null)}
              className={cn(
                "relative flex items-center justify-between px-3 py-1.5 transition-colors gap-2 group hover:bg-muted/40",
                isHighlighted && "bg-primary/10 font-semibold",
                isFieldMatch && "bg-amber-500/10 text-amber-900 dark:text-amber-200",
              )}
            >
              {/* Left Handle (Target) */}
              <Handle
                type="target"
                position={Position.Left}
                id={`in-${field.name}`}
                className="size-2.5 !bg-primary/80 !border-2 !border-card hover:!scale-125 transition-transform"
                style={{ left: -5 }}
              />

              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                {field.pk && (
                  <span title="Primary Key" className="shrink-0 text-amber-500 font-bold">
                    <Key className="size-3" />
                  </span>
                )}
                <span className={cn("truncate text-foreground/90 font-medium", field.pk && "font-bold text-foreground")}>{field.name}</span>
                {field.notNull && !field.pk && (
                  <span className="text-destructive text-[10px] shrink-0" title="NOT NULL">
                    *
                  </span>
                )}
                {field.unique && (
                  <span className="text-[9px] px-1 rounded bg-blue-500/10 text-blue-500 font-semibold shrink-0" title="UNIQUE">
                    UQ
                  </span>
                )}
                {field.default && (
                  <span
                    className="text-[9px] px-1 rounded bg-muted text-muted-foreground truncate max-w-[70px] opacity-60 shrink-0"
                    title={`Default: ${field.default}`}
                  >
                    ={field.default}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-mono", getTypeColor(field.type))}>{field.type}</span>
                {field.note && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span className="text-muted-foreground/60 hover:text-foreground cursor-help">
                          <Info className="size-3" />
                        </span>
                      }
                    />
                    <TooltipContent side="top" className="text-xs max-w-xs">
                      {field.note}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>

              {/* Right Handle (Source) */}
              <Handle
                type="source"
                position={Position.Right}
                id={`out-${field.name}`}
                className="size-2.5 !bg-primary/80 !border-2 !border-card hover:!scale-125 transition-transform"
                style={{ right: -5 }}
              />
            </div>
          );
        })}
      </div>

      {/* Show more toggle */}
      {table.fields.length > 8 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand();
          }}
          className="w-full text-center py-1.5 text-[11px] font-sans font-medium text-muted-foreground hover:text-foreground bg-muted/20 hover:bg-muted/50 border-t border-border/40 transition-colors"
        >
          {expanded ? "Collapse fields" : `+${hiddenCount} more fields…`}
        </button>
      )}
    </div>
  );
}

interface DbmlCustomEdgeData {
  fromDomId?: string;
  toDomId?: string;
  fromCardinality?: string;
  toCardinality?: string;
  kind?: "real" | "virtual";
  label?: string;
}

function DbmlCustomEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style, markerEnd, data }: EdgeProps) {
  const edgeData = data as DbmlCustomEdgeData | undefined;
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetPosition,
    targetX,
    targetY,
    curvature: 0.25,
  });

  const isVirtual = edgeData?.kind === "virtual";

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          ...style,
          stroke: isVirtual ? "var(--primary)" : "var(--muted-foreground)",
          strokeWidth: 1.75,
          strokeDasharray: isVirtual ? "5 4" : undefined,
        }}
        {...(markerEnd ? { markerEnd } : {})}
      />
      {edgeData?.label && (
        <foreignObject width={120} height={20} x={labelX - 60} y={labelY - 10} className="pointer-events-none overflow-visible">
          <div className="flex items-center justify-center">
            <span className="px-1.5 py-0.5 rounded-full text-[9px] font-mono bg-card border border-border shadow-xs text-muted-foreground">
              {edgeData.label}
            </span>
          </div>
        </foreignObject>
      )}
      {/* Cardinality Badges */}
      {edgeData?.fromCardinality && (
        <foreignObject width={20} height={16} x={sourceX + (sourcePosition === Position.Right ? 4 : -24)} y={sourceY - 8}>
          <span className="text-[9px] font-bold font-mono px-1 rounded bg-card/90 border border-border/60 text-muted-foreground shadow-xs">
            {edgeData.fromCardinality}
          </span>
        </foreignObject>
      )}
      {edgeData?.toCardinality && (
        <foreignObject width={20} height={16} x={targetX + (targetPosition === Position.Left ? -24 : 4)} y={targetY - 8}>
          <span className="text-[9px] font-bold font-mono px-1 rounded bg-card/90 border border-border/60 text-muted-foreground shadow-xs">
            {edgeData.toCardinality}
          </span>
        </foreignObject>
      )}
    </>
  );
}

const NODE_TYPES = { dbmlTable: DbmlTableNode };
const EDGE_TYPES = { dbmlEdge: DbmlCustomEdge };

function FitViewButton() {
  const { fitView } = useReactFlow();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 px-2 text-xs gap-1"
      onClick={() => fitView({ padding: 0.2, duration: 300 })}
      title="Fit Diagram to View"
    >
      <Focus className="size-3.5" />
      <span>Fit</span>
    </Button>
  );
}

export interface DbmlDiagramProps {
  dbml: string;
  className?: string | undefined;
  height?: number | string | undefined;
}

export function DbmlDiagram({ dbml, className, height = 560 }: DbmlDiagramProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [direction, setDirection] = useState<"LR" | "TB">("LR");
  const [expandedMap, setExpandedMap] = useState<Map<string, boolean>>(new Map());
  const [allExpanded, setAllExpanded] = useState(false);
  const [highlightedFieldId, setHighlightedFieldId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const {
    data: graph = EMPTY_GRAPH,
    isPending,
    isError,
  } = useQuery({
    queryKey: ["dbml-graph", dbml],
    queryFn: ({ signal }) => request.post<DbmlDiagramGraph>("/api/ai/dbml-graph", { dbml }, { signal }),
    enabled: dbml.trim().length > 0,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  const toggleTableExpand = useCallback((tableId: string) => {
    setExpandedMap((prev) => {
      const next = new Map(prev);
      next.set(tableId, !next.get(tableId));
      return next;
    });
  }, []);

  const toggleAllExpanded = useCallback(() => {
    setAllExpanded((prev) => {
      const next = !prev;
      const m = new Map<string, boolean>();
      for (const t of graph.tables) m.set(t.id, next);
      setExpandedMap(m);
      return next;
    });
  }, [graph.tables]);

  const copyDbml = useCallback(() => {
    navigator.clipboard.writeText(dbml);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [dbml]);

  // Layout calculations
  const positions = useMemo(() => {
    return layoutDbmlGraph(graph, direction, expandedMap);
  }, [graph, direction, expandedMap]);

  // Nodes for ReactFlow
  const rfNodes: Node<TableNodeData>[] = useMemo(() => {
    return graph.tables.map((table) => {
      const pos = positions.get(table.id) ?? { x: 0, y: 0 };
      const isExpanded = expandedMap.get(table.id) ?? allExpanded;

      return {
        id: table.id,
        type: "dbmlTable",
        position: pos,
        data: {
          table,
          searchQuery,
          expanded: isExpanded,
          highlightedFieldId,
          highlightedEdges: new Set(),
          onToggleExpand: () => toggleTableExpand(table.id),
          onFieldHover: setHighlightedFieldId,
        },
      };
    });
  }, [graph.tables, positions, expandedMap, allExpanded, searchQuery, highlightedFieldId, toggleTableExpand]);

  // Edges for ReactFlow
  const rfEdges: Edge[] = useMemo(() => {
    return graph.relationships.map((rel) => {
      const fromCol = rel.fromColumns[0];
      const toCol = rel.toColumns[0];
      const fromTableId = `${rel.fromSchema}.${rel.fromTable}`;
      const toTableId = `${rel.toSchema}.${rel.toTable}`;

      const fromDomId = fromCol ? `${fromTableId}.${fromCol}` : undefined;
      const toDomId = toCol ? `${toTableId}.${toCol}` : undefined;
      const isHighlighted = highlightedFieldId === fromDomId || highlightedFieldId === toDomId;

      return {
        id: rel.id,
        source: fromTableId,
        target: toTableId,
        sourceHandle: fromCol ? `out-${fromCol}` : null,
        targetHandle: toCol ? `in-${toCol}` : null,
        type: "dbmlEdge",
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: isHighlighted ? "var(--primary)" : "var(--muted-foreground)",
          width: 14,
          height: 14,
        },
        style: {
          stroke: isHighlighted ? "var(--primary)" : undefined,
          strokeWidth: isHighlighted ? 2.5 : 1.75,
        },
        data: {
          fromDomId,
          toDomId,
          fromCardinality: rel.fromCardinality,
          toCardinality: rel.toCardinality,
          kind: rel.kind,
          label: rel.label,
        },
      } satisfies Edge;
    });
  }, [graph.relationships, highlightedFieldId]);

  if (!dbml.trim() || graph.tables.length === 0) {
    return (
      <div
        className={cn("flex flex-col items-center justify-center rounded-xl border p-8 text-center bg-card/50", className)}
        style={{ height }}
      >
        <Database className="size-10 text-muted-foreground/40 mb-3" />
        <p className="text-sm font-semibold text-foreground">
          {!dbml.trim()
            ? "No schema tables to display"
            : isError
              ? "Couldn't render the schema diagram"
              : isPending
                ? "Loading schema diagram…"
                : "No schema tables to display"}
        </p>
        <p className="text-xs text-muted-foreground mt-1 max-w-sm">
          Schema tables and relationships explored by the agent will appear here as an interactive ERD diagram.
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn("flex flex-col rounded-xl border border-border/70 overflow-hidden bg-background shadow-sm", className)}
      style={{ height }}
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-border/70 bg-card/80 backdrop-blur-xs">
        {/* Left: Search Box */}
        <div className="flex items-center gap-2">
          <div className="w-48 sm:w-60">
            <InputGroup className="h-7 text-xs shadow-none">
              <InputGroupAddon align="inline-start">
                <Search className="size-3 text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Filter tables/columns…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="text-xs"
              />
              {searchQuery && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" onClick={() => setSearchQuery("")} title="Clear">
                    <X className="size-3" />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>
        </div>

        {/* Right: Stats & Controls */}
        <div className="flex items-center gap-1.5">
          {/* Stats Badge */}
          <div className="hidden sm:flex items-center gap-2 text-[11px] font-mono px-2 py-0.5 rounded-md bg-muted/60 text-muted-foreground border border-border/40">
            <span>{graph.stats.tableCount} tables</span>
            <span>·</span>
            <span>{graph.stats.fieldCount} cols</span>
            <span>·</span>
            <span>{graph.stats.relationshipCount} refs</span>
          </div>

          {/* Direction Toggle */}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
            onClick={() => setDirection((d) => (d === "LR" ? "TB" : "LR"))}
            title={`Switch layout to ${direction === "LR" ? "Top-Bottom" : "Left-Right"}`}
          >
            <Layers className="size-3.5" />
            <span>{direction}</span>
          </Button>

          {/* Expand/Collapse All */}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
            onClick={toggleAllExpanded}
            title={allExpanded ? "Collapse large tables" : "Expand all table columns"}
          >
            <span>{allExpanded ? "Collapse" : "Expand"}</span>
          </Button>

          {/* Copy Schema */}
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
            onClick={copyDbml}
            title="Copy schema text to clipboard"
          >
            {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </Button>
        </div>
      </div>

      {/* Main Content Area: Visual Diagram Canvas */}
      <div className="flex-1 min-h-0 flex relative">
        <div className="flex-1 min-h-0 relative">
          <ReactFlowProvider>
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={NODE_TYPES}
              edgeTypes={EDGE_TYPES}
              nodesConnectable={false}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              proOptions={{ hideAttribution: true }}
              minZoom={0.2}
              maxZoom={2}
            >
              <Background gap={18} size={1} color="var(--border)" />
              <Controls showInteractive={false} position="bottom-right" className="!bg-card !border-border !shadow-md" />
              <div className="absolute top-3 right-3 z-10">
                <FitViewButton />
              </div>
            </ReactFlow>
          </ReactFlowProvider>
        </div>
      </div>
    </div>
  );
}
