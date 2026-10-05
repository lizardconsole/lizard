"use client";

import type { ConnectionTableParams } from "@/lib/types/route";
import { Suspense, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { useFreshRow } from "@/components/browse/use-fresh-row";
import { RowEditorForm } from "@/components/browse/row-editor";
import { useSchemaParam, tableHref } from "@/components/browse/use-schema-param";
import { useRedirect, useRedirectTarget } from "@/hooks/redirect";
import { Link } from "@/components/link";
import { X } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";

function NewRowView() {
  const params = useParams<ConnectionTableParams>();
  const search = useSearchParams();
  const schema = useSchemaParam();
  const { meta } = useTableMeta(params.connection, schema, params.table);
  const [editorMode, setEditorMode] = useState<"fields" | "json">("fields");

  const fromPk = useMemo(() => {
    try {
      const raw = search.get("from");
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }, [search]);

  const { data: duplicateFrom, error, isFetching } = useFreshRow(params.connection, meta?.schema, params.table, fromPk, !!meta && !!fromPk);

  const backHref = tableHref({ connection: params.connection, schema: meta?.schema, table: params.table });
  const redirect = useRedirect();
  const cancelHref = useRedirectTarget(backHref);
  const done = () => redirect(backHref);

  return (
    <div className="container">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: params.connection, link: `/browse/${params.connection}` },
          { label: meta?.label ?? params.table, link: backHref },
          { label: fromPk ? "Duplicate" : "New" },
        ]}
      />
      <div className="mb-4 flex items-center justify-between gap-2">
        <h1 className="text-lg font-semibold">
          {fromPk ? `Duplicate ${meta?.label ?? params.table} row` : `New ${meta?.label ?? params.table} row`}
        </h1>
        {meta?.engine === "mongo" && (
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
      </div>

      {!meta || (fromPk && isFetching && !duplicateFrom) ? (
        <Card>
          <CardContent className="space-y-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </CardContent>
        </Card>
      ) : fromPk && (error || !duplicateFrom) ? (
        <Card>
          <CardContent>
            <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
              {error instanceof Error ? error.message : "Couldn't load the row to duplicate."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent>
            <RowEditorForm
              meta={meta}
              row={null}
              duplicateFrom={duplicateFrom ?? null}
              editorMode={editorMode}
              onDone={done}
              onCancel={() => redirect(backHref)}
              cancel={
                <Link href={cancelHref} render={<AsyncButton variant="secondary" icon={X} />}>
                  Cancel
                </Link>
              }
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function NewRowPageClient() {
  return (
    <Suspense
      fallback={
        <div className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </div>
      }
    >
      <NewRowView />
    </Suspense>
  );
}
