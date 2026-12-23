import type { ConnectionTableParams, ParamsProps, SearchParamsProps } from "@/lib/types/route";
import type { Metadata } from "next";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { permission } from "@/lib/auth/permission";
import { getRow } from "@/app/api/data/crud";
import { EditRowPageClient } from "./edit-row-client";

type Params = ParamsProps<ConnectionTableParams> & SearchParamsProps<EditSearchParams>;

interface EditSearchParams {
  pk?: string;
  schema?: string;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { table } = await params;
  return { title: `Edit row · ${table}` };
}

export default async function EditRowPage({ params, searchParams }: Params) {
  const { connection, table } = await params;
  const { pk: pkParam, schema: schemaParam } = await searchParams;
  const schema = schemaParam || null;
  const qc = new QueryClient();

  if (pkParam) {
    try {
      await permission.connection(connection, "read");
      const pk = JSON.parse(pkParam) as Record<string, unknown>;
      const { signal } = new AbortController();
      const { row } = await getRow(connection, schema, table, pk, { signal });
      qc.setQueryData(["row-editor-row", connection, schema, table, pk], row);
    } catch {}
  }

  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <EditRowPageClient />
    </HydrationBoundary>
  );
}
