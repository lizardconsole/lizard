import { HydrationBoundary, QueryClient, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import type { ConnectionTableParams, ParamsProps, SearchParamsProps } from "@/lib/types/route";
import { hydrateTable } from "./hydrate-table";
import { TableClient } from "./table-client";

interface TableSearchParams {
  schema?: string;
}

type TablePageProps = ParamsProps<ConnectionTableParams> & SearchParamsProps<TableSearchParams>;

export default async function TablePage({ params, searchParams }: TablePageProps) {
  const [{ connection }, { schema }] = await Promise.all([params, searchParams]);
  const user = await currentUser();
  const qc = new QueryClient();
  if (user) await hydrateTable(qc, user, connection, schema || null);

  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <TableClient />
    </HydrationBoundary>
  );
}
