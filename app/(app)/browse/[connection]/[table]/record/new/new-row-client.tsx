"use client";

import { Suspense, useMemo } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { useFreshRow } from "@/components/browse/use-fresh-row";
import { RowEditorForm } from "@/components/browse/row-editor";
import { useSchemaParam, tableHref } from "@/components/browse/use-schema-param";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";

function NewRowView() {
  const params = useParams<{ connection: string; table: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const schema = useSchemaParam();
  const { meta } = useTableMeta(params.connection, schema, params.table);

  const fromPk = useMemo(() => {
    try {
      const raw = search.get("from");
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }, [search]);

  const {
    data: duplicateFrom,
    error,
    isFetching,
  } = useFreshRow(params.connection, meta?.schema, params.table, fromPk, !!meta && !!fromPk);

  const backHref = tableHref({ connection: params.connection, schema: meta?.schema, table: params.table });
  const done = () => router.push(backHref);

  return (
    <div className="container max-w-4xl">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: params.connection, link: `/browse/${params.connection}` },
          { label: meta?.label ?? params.table, link: backHref },
          { label: fromPk ? "Duplicate" : "New" },
        ]}
      />
      <h1 className="text-lg font-semibold mb-4">
        {fromPk ? `Duplicate ${meta?.label ?? params.table} row` : `New ${meta?.label ?? params.table} row`}
      </h1>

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
              editorMode="fields"
              onDone={done}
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
