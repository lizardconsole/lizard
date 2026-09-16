"use client";

import { useState, useMemo, useRef, useEffect, useId } from "react";
import { useSearchParams } from "next/navigation";
import { z } from "zod";
import { X } from "lucide-react";
import type { VfkPair, VfkConstant, TableInfo, ResolvedVirtualFk } from "@/lib/types";
import { SAME_SCHEMA } from "@/lib/introspect/virtual-fk";
import { effectiveKey, guessRelationshipColumns, promoteColumns } from "@/lib/introspect/heuristics";
import { resolveColumnOverrides } from "@/lib/introspect/overrides";
import { request } from "@/lib/request";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ColumnsSelect } from "@/components/browse/columns-select";
import { DataSelect } from "@/components/ui/data-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ForeignKeyLists } from "../fk-lists";
import { createQuerySchema } from "@/hooks/use-query-schema";
import { useSchemaMeta, type TableMeta } from "@/components/browse/use-table-meta";
import { useConnections, useConnection } from "@/components/connections/use-connections";
import { supportsSchemas } from "@/lib/types";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxGroup,
  ComboboxLabel,
  ComboboxEmpty,
  ComboboxCollection,
} from "@/components/ui/combobox";
interface ConstantItem {
  value: string;
  label: string;
}

interface ConstantGroup {
  label: string;
  items: ConstantItem[];
}

interface VirtualFkEditorProps {
  meta: TableMeta;
  schemaTables: TableInfo[];
  allVirtualFks: ResolvedVirtualFk[];
  fromSchema: string;
  fromTable: string;
  defaultToSchema: string;
  onSaved: () => void;
}

const useVfkParams = createQuerySchema({ vfk: z.string().default("") });

export function VirtualFkEditor({
  meta,
  schemaTables,
  allVirtualFks,
  fromSchema,
  fromTable,
  defaultToSchema,
  onSaved,
}: VirtualFkEditorProps) {
  const id = useId();
  const [mode, setMode] = useState<"simple" | "advanced">("simple");
  const [toConnection, setToConnection] = useState(meta.connection);
  const [toSchema, setToSchema] = useState(defaultToSchema);
  const [toTable, setToTable] = useState("");
  const [pairs, setPairs] = useState<VfkPair[]>([{ from: "", to: "" }]);
  const [constants, setConstants] = useState<VfkConstant[]>([]);
  const [label, setLabel] = useState("");
  const [joinHint, setJoinHint] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const searchParams = useSearchParams();
  const [{ vfk: editingId }, setVfkParam] = useVfkParams();
  const editing = meta.virtualFks.find((v) => v.id === editingId) ?? null;
  const lastGuess = useRef<VfkPair | null>(null);

  const { data: connectionOptions = [] } = useConnections();
  const { connection: toConn } = useConnection(toConnection || undefined);
  const toConnHasSchema = !!toConn && supportsSchemas(toConn.engine);
  const { schemas: toConnSchemas, isLoading: toSchemasLoading } = useConnectionSchemas(
    toConnHasSchema ? toConnection : undefined,
  );
  const repSchemaName = !toConnHasSchema ? undefined : toSchema === SAME_SCHEMA ? meta.resolvedSchema : toSchema;
  const { schemaMeta: targetSchemaMeta } = useSchemaMeta(toConnection || undefined, repSchemaName);
  const rawTargetTable = targetSchemaMeta?.tables.find((t) => t.name === toTable);
  const targetTable = useMemo(
    () =>
      rawTargetTable && targetSchemaMeta && toConn
        ? promoteColumns(
            rawTargetTable,
            resolveColumnOverrides(targetSchemaMeta.columnOverrides, toConn.id, repSchemaName ?? "", toTable),
          )
        : rawTargetTable,
    [rawTargetTable, targetSchemaMeta, toConn, repSchemaName, toTable],
  );

  const targetColumns = targetTable?.columns ?? [];
  const sourceColumnsByName = useMemo(() => new Map(meta.table.columns.map((c) => [c.name, c])), [meta.table.columns]);
  const targetColumnsByName = useMemo(() => new Map(targetColumns.map((c) => [c.name, c])), [targetColumns]);

  const pairsFilled = pairs.length > 0 && pairs.every((p) => p.from && p.to);
  const canAdd = !!toConnection && !!toSchema && !!toTable && pairsFilled;
  const showTargetScope = mode === "advanced";

  function setEditingId(id: string | null) {
    setVfkParam({ vfk: id });
  }

  useEffect(() => {
    if (!editing) return;
    const toName = editing.toConnectionName ?? meta.connection;
    setMode(editing.toConnection !== meta.connectionId || editing.toSchema !== defaultToSchema ? "advanced" : "simple");
    setToConnection(toName);
    setToSchema(editing.toSchema);
    setToTable(editing.toTable);
    setPairs(editing.pairs.length ? editing.pairs : [{ from: "", to: "" }]);
    setConstants(editing.constants);
    setLabel(editing.label ?? "");
    setJoinHint(editing.joinHint ?? "");
    setError(null);
    lastGuess.current = null;
  }, [editingId, editing?.id]);

  function cancelEdit() {
    setEditingId(null);
    reset();
  }

  function switchMode(m: "simple" | "advanced") {
    setMode(m);
    if (m === "simple") {
      setToConnection(meta.connection);
      setToSchema(defaultToSchema);
      setToTable("");
    }
  }

  function setPair(i: number, patch: Partial<VfkPair>) {
    setPairs((s) => s.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));
  }
  function setConst(i: number, patch: Partial<VfkConstant>) {
    setConstants((s) => s.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  }

  function reset() {
    setMode("simple");
    setToConnection(meta.connection);
    setToSchema(defaultToSchema);
    setToTable("");
    setPairs([{ from: "", to: "" }]);
    lastGuess.current = null;
    setConstants([]);
    setLabel("");
    setJoinHint("");
    setError(null);
  }

  function pickTable(t: string) {
    setToTable(t);
    const target = targetSchemaMeta?.tables.find((x) => x.name === t);
    if (!target) return;

    const pk = effectiveKey(target)[0] ?? target.columns[0]?.name ?? "";
    const sourceCols = meta.table.columns.map((c) => c.name);
    const targetCols = target.columns.map((c) => c.name);

    const guess = guessRelationshipColumns(sourceCols, targetCols, t, pk);
    const prev = lastGuess.current;

    setPairs((s) => {
      const untouched =
        s.length === 1 && ((!s[0]!.from && !s[0]!.to) || (s[0]!.from === prev?.from && s[0]!.to === prev?.to));
      if (!untouched) return s;
      return [guess];
    });
    lastGuess.current = guess;
  }

  async function submit() {
    setError(null);
    if (!toConn) {
      setError("Pick a target connection");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(editingId ? `/api/virtual-fks/${editingId}` : "/api/virtual-fks", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromConnection: meta.connectionId,
          fromSchema,
          fromTable,
          toConnection: toConn.id,
          toSchema,
          toTable,
          pairs,
          constants: constants.filter((c) => c.toColumn),
          label: label || null,
          joinHint: joinHint || null,
        }),
      });
      if (!res.ok) {
        setError((await res.json()).error ?? "Failed to save");
        return;
      }
      if (editingId) setEditingId(null);
      reset();
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    setDeletingId(id);
    setError(null);
    try {
      await request.del(`/api/virtual-fks/${id}`);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setDeletingId(null);
    }
  }

  const connectionNameById = new Map(
    allVirtualFks.flatMap((v) => [
      [v.fromConnection, v.fromConnectionName],
      [v.toConnection, v.toConnectionName],
    ]),
  );
  const resolveConnectionName = (id: string) => connectionNameById.get(id) ?? id;

  return (
    <div className="space-y-6">
      <Card className="p-4 gap-3">
        <div>
          <div className="text-[11px] mb-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
            Target
          </div>
          <Tabs value={mode} onValueChange={(v) => switchMode(v as "simple" | "advanced")}>
            <TabsList variant="default">
              <TabsTrigger value="simple">Simple (same schema)</TabsTrigger>
              <TabsTrigger value="advanced">Advanced (cross-service)</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          Links{" "}
          <span className="code">
            {fromSchema}.{fromTable}
          </span>{" "}
          to a target table. Source scope follows this page.
        </p>

        <div className="grid lg:grid-cols-2 gap-x-6 gap-y-3 items-start">
          <div className="space-y-3">
            <div
              className={`grid gap-3 ${showTargetScope ? (toConnHasSchema ? "sm:grid-cols-3" : "sm:grid-cols-2") : "grid-cols-1"}`}
            >
              {showTargetScope && (
                <>
                  <div>
                    <label className="label">Target connection</label>
                    <DataSelect
                      items={connectionOptions}
                      value={toConn}
                      onChange={(picked) => {
                        const name = picked?.name ?? "";
                        setToConnection(name);
                        setToTable("");
                        const hasSchema = !!picked && supportsSchemas(picked.engine);
                        setToSchema(!picked || hasSchema ? "" : picked.database);
                      }}
                      getValue={(c) => c.name}
                      getLabel={(c) => c.label}
                      placeholder="— select —"
                      className="w-full"
                    />
                  </div>
                  {toConnHasSchema && (
                    <div>
                      <label className="label">Target schema</label>
                      <DataSelect
                        items={[
                          { value: SAME_SCHEMA, label: "Same schema as row" },
                          ...toConnSchemas.map((s) => ({ value: s, label: s })),
                        ]}
                        value={toSchema ? { value: toSchema, label: toSchema } : null}
                        disabled={!toConn}
                        loading={toSchemasLoading}
                        onChange={(o) => {
                          setToSchema(o?.value ?? "");
                          setToTable("");
                        }}
                        placeholder="— select —"
                        className="w-full"
                      />
                    </div>
                  )}
                </>
              )}
              <div>
                <label className="label" htmlFor={`${id}-target-table`}>
                  {showTargetScope ? "Target table" : "References table"}
                </label>
                <Combobox
                  items={targetSchemaMeta?.tables.map((t) => t.name) ?? []}
                  value={toTable}
                  onValueChange={(val) => {
                    if (val) pickTable(val);
                  }}
                  disabled={!toSchema}
                >
                  <ComboboxInput
                    id={`${id}-target-table`}
                    placeholder="— select table —"
                    className="w-full"
                    disabled={!toSchema}
                  />
                  <ComboboxContent>
                    <ComboboxEmpty>No tables found</ComboboxEmpty>
                    <ComboboxList>
                      {(t) => (
                        <ComboboxItem key={t} value={t}>
                          {t}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              </div>
            </div>

            <div>
              <label className="label">Join on</label>
              <div className="space-y-2">
                {pairs.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <ColumnsSelect
                      items={meta.table.columns}
                      value={sourceColumnsByName.get(p.from) ?? null}
                      onChange={(col) => setPair(i, { from: col?.name ?? "" })}
                      placeholder="— this column —"
                      className="flex-1"
                    />
                    <span className="shrink-0" style={{ color: "var(--muted-foreground-faint)" }}>
                      =
                    </span>
                    <ColumnsSelect
                      items={targetColumns}
                      value={targetColumnsByName.get(p.to) ?? null}
                      onChange={(col) => setPair(i, { to: col?.name ?? "" })}
                      placeholder="— target column —"
                      className="flex-1"
                      disabled={!targetTable}
                    />
                    <Button
                      variant="secondary"
                      size="icon-sm"
                      className="shrink-0"
                      disabled={pairs.length === 1}
                      onClick={() => setPairs((s) => s.filter((_, idx) => idx !== i))}
                    >
                      <X />
                    </Button>
                  </div>
                ))}
                <Button variant="secondary" size="sm" onClick={() => setPairs((s) => [...s, { from: "", to: "" }])}>
                  + Add column (composite key)
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="label">Constant filters (optional)</label>
              <div className="space-y-2">
                {constants.map((c, i) => {
                  const constantGroups = [
                    {
                      label: `Source: ${fromTable}`,
                      items: meta.table.columns.map((sc) => ({ value: `source::${sc.name}`, label: sc.name })),
                    },
                    ...(targetTable
                      ? [
                          {
                            label: `Target: ${toTable}`,
                            items: targetColumns.map((tc) => ({ value: `target::${tc.name}`, label: tc.name })),
                          },
                        ]
                      : []),
                  ];
                  const selectedValue = c.toColumn ? `${c.side || "target"}::${c.toColumn}` : "";
                  const selected =
                    constantGroups.flatMap((g) => g.items).find((it) => it.value === selectedValue) ?? null;

                  return (
                    <div key={i} className="flex items-center gap-2">
                      <Combobox
                        items={constantGroups}
                        value={selected}
                        onValueChange={(item: ConstantItem | null) => {
                          if (!item) {
                            setConst(i, { toColumn: "", side: "target" });
                            return;
                          }
                          const [side = "target", col = ""] = item.value.split("::");
                          setConst(i, { toColumn: col, side: side as "source" | "target" });
                        }}
                        disabled={!targetTable}
                      >
                        <ComboboxInput placeholder="— select column —" className="flex-1" disabled={!targetTable} />
                        <ComboboxContent>
                          <ComboboxEmpty>No columns found</ComboboxEmpty>
                          <ComboboxList>
                            <ComboboxCollection>
                              {(group: ConstantGroup) => (
                                <ComboboxGroup key={group.label} items={group.items}>
                                  <ComboboxLabel>{group.label}</ComboboxLabel>
                                  <ComboboxCollection>
                                    {(item: ConstantItem) => (
                                      <ComboboxItem key={item.value} value={item}>
                                        {item.label}
                                      </ComboboxItem>
                                    )}
                                  </ComboboxCollection>
                                </ComboboxGroup>
                              )}
                            </ComboboxCollection>
                          </ComboboxList>
                        </ComboboxContent>
                      </Combobox>
                      <span className="shrink-0" style={{ color: "var(--muted-foreground-faint)" }}>
                        =
                      </span>
                      <Input
                        className="flex-1"
                        placeholder="value, e.g. user"
                        value={c.value}
                        onChange={(e) => setConst(i, { value: e.target.value })}
                      />
                      <Button
                        variant="secondary"
                        size="icon-sm"
                        className="shrink-0"
                        onClick={() => setConstants((s) => s.filter((_, idx) => idx !== i))}
                      >
                        <X />
                      </Button>
                    </div>
                  );
                })}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setConstants((s) => [...s, { toColumn: "", side: "target", value: "" }])}
                >
                  + Add constant filter
                </Button>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor={`${id}-label`}>
                  Label (optional)
                </label>
                <Input
                  id={`${id}-label`}
                  placeholder="e.g. Owner"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor={`${id}-join-hint`}>
                  AI join hint (optional)
                </label>
                <Input
                  id={`${id}-join-hint`}
                  placeholder="free-text for complex joins"
                  value={joinHint}
                  onChange={(e) => setJoinHint(e.target.value)}
                />
              </div>
            </div>
          </div>
        </div>

        {error && (
          <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button disabled={!canAdd || saving} onClick={submit}>
            {saving ? "Saving…" : editing ? "Save changes" : "Add relationship"}
          </Button>
          <Button variant="secondary" onClick={editing ? cancelEdit : reset}>
            {editing ? "Cancel" : "Reset"}
          </Button>
        </div>
      </Card>

      <div>
        <ForeignKeyLists
          table={meta.table}
          schemaTables={schemaTables}
          virtualFks={meta.virtualFks}
          allVirtualFks={allVirtualFks}
          connectionId={meta.connectionId}
          resolveConnectionName={resolveConnectionName}
          connection={meta.connection}
          deletingId={deletingId}
          onDeleteVirtualFk={remove}
          editingId={editingId}
          editHref={(id) => {
            const q = new URLSearchParams(searchParams);
            q.set("vfk", id);
            return `?${q.toString()}`;
          }}
          saving={saving && !editingId}
        />
      </div>
    </div>
  );
}
