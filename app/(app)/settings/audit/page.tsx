import type { Metadata } from "next";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { permission } from "@/lib/auth/permission";
import { getUserById } from "@/lib/auth/store";
import { getConnectionOption, toConnectionOption } from "@/lib/metadata/connection";
import { connectionByNameKey } from "@/lib/query-keys";
import type { RawQueryParams } from "@/lib/query-string";
import { AuditTab } from "./audit-tab";

type Params = { searchParams: Promise<RawQueryParams> };

export const metadata: Metadata = { title: "Audit Log" };

export default async function Page({ searchParams }: Params) {
  const qc = new QueryClient();

  try {
    const user = await permission();
    const sp = await searchParams;
    const actorId = typeof sp.actor === "string" ? sp.actor : undefined;
    const connectionId = typeof sp.connection === "string" ? sp.connection : undefined;

    if (actorId) {
      const target = (await permission.can.view(user, actorId)) ? await getUserById(actorId) : null;
      qc.setQueryData(["users", "byId", actorId], target ? { id: target.id, email: target.email, name: target.name } : null);
    }

    if (connectionId) {
      const conn = await getConnectionOption(connectionId);
      const value =
        conn && (await permission.can.read(user, conn.id)) ? toConnectionOption(conn, await permission.can.write(user, conn.id)) : null;
      qc.setQueryData(connectionByNameKey(connectionId), value);
    }
  } catch {}

  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <AuditTab />
    </HydrationBoundary>
  );
}
