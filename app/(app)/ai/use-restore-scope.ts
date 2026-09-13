"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useConnection } from "@/components/connections/use-connections";
import { request } from "@/lib/request";
import { userConnPrefKey } from "@/lib/query-keys";

interface RestoredScope {
  scope: string[];
  schemaScope: string[];
}

export function useRestoreScope(restoredScope: RestoredScope | null, setScope: (next: string[]) => void): void {
  const connectionName = restoredScope?.scope.length === 1 ? restoredScope.scope[0] : null;
  const { connection } = useConnection(connectionName ?? undefined);
  const connectionId = connection?.id ?? null;
  const qc = useQueryClient();

  useEffect(() => {
    if (!restoredScope) return;
    if (connectionName && !connectionId) return;
    setScope(restoredScope.scope);
    if (connectionId) {
      qc.setQueryData(userConnPrefKey(connectionId, "schemaScope"), restoredScope.schemaScope);
      request
        .post("/api/conn-prefs", { connectionId, key: "schemaScope", value: restoredScope.schemaScope })
        .catch(() => {});
    }
  }, [restoredScope, connectionId, connectionName]);
}
