"use client";

import { Suspense, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { useFreshRow } from "@/components/browse/use-fresh-row";
import { RowEditorForm } from "@/components/browse/row-editor";
import { useSchemaParam, tableHref, recordNewHref } from "@/components/browse/use-schema-param";
import { useCurrentLocation, useRedirect } from "@/hooks/redirect";
import Link from "next/link";
import { Copy, X } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/button";
import { cn } from "@/lib/utils";

function EditRowView() {
  const params = useParams<{ connection: string; table: string }>();
  const search = useSearchParams();
  const schema = useSchemaParam();
  const { meta } = useTableMeta(params.connection, schema, params.table);
  const [editorMode, setEditorMode] = useState<"fields" | "json">("fields");

  const pk = useMemo(() => {
    try {
      const raw = search.get("pk");
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }, [search]);

  const { data: row, error, isFetching } = useFreshRow(params.connection, meta?.schema, params.table, pk, !!meta);

  const backHref = tableHref({ connection: params.connection, schema: meta?.schema, table: params.table });
  const currentLocation = useCurrentLocation();
  const redirect = useRedirect();
  const done = () => redirect(backHref);

  return (
    <div className="container">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: params.connection, link: `/browse/${params.connection}` },
          { label: meta?.label ?? params.table, link: backHref },
          { label: "Edit" },
        ]}
      />
      <h1 className={cn("text-lg font-semibold", meta && pk ? "mb-2" : "mb-4")}>Edit {meta?.label ?? params.table}</h1>
      {meta && pk && (
        <div className="mb-4 flex items-center justify-end gap-1.5">
          {meta.engine === "mongo" && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12px]"
              onClick={() => setEditorMode((m) => (m === "fields" ? "json" : "fields"))}
            >
              {editorMode === "json" ? "Switch to fields" : "Switch to JSON"}
            </Button>
          )}
          {meta.writable && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[12px]"
              nativeButton={false}
              render={
                <Link
                  href={recordNewHref({
                    connection: params.connection,
                    schema: meta.schema,
                    table: params.table,
                    duplicateFromPk: pk,
                    redirect: currentLocation,
                  })}
                />
              }
            >
              <Copy className="size-3.5" /> Duplicate
            </Button>
          )}
        </div>
      )}

      {!meta || (isFetching && !row) ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </CardContent>
        </Card>
      ) : error || !pk || !row ? (
        <Card>
          <CardContent>
            <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
              {error instanceof Error
                ? error.message
                : "Couldn't load this row — it may have been deleted since you last saw it."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent>
            <RowEditorForm
              meta={meta}
              row={row}
              editorMode={editorMode}
              onDone={done}
              onCancel={() => redirect(backHref)}
              cancel={
                <Button type="button" variant="secondary" onClick={() => redirect(backHref)}>
                  <X className="size-3.5" />
                  Cancel
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function EditRowPageClient() {
  return (
    <Suspense
      fallback={
        <div className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </div>
      }
    >
      <EditRowView />
    </Suspense>
  );
}
