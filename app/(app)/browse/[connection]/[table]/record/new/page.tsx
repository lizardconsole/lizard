import type { ConnectionTableParams, ParamsProps, SearchParamsProps } from "@/lib/types/route";
import type { Metadata } from "next";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { permission } from "@/lib/auth/permission";
import { getRow } from "@/app/api/data/crud";
import { NewRowPageClient } from "./new-row-client";

type Params = ParamsProps<ConnectionTableParams> & SearchParamsProps<NewSearchParams>;

interface NewSearchParams {
  from?: string;
  schema?: string;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { table } = await params;
  return { title: `New row · ${table}` };
}

export default async function NewRowPage({ params, searchParams }: Params) {
  const { connection, table } = await params;
  const { from: fromParam, schema: schemaParam } = await searchParams;
  const schema = schemaParam || null;
  const qc = new QueryClient();

  if (fromParam) {
    try {
      await permission.connection(connection, "read");
      const pk = JSON.parse(fromParam) as Record<string, unknown>;
      const { signal } = new AbortController();
      const { row } = await getRow(connection, schema, table, pk, { signal });
      qc.setQueryData(["row-editor-row", connection, schema, table, pk], row);
    } catch {}
  }

  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <NewRowPageClient />
    </HydrationBoundary>
  );
}
