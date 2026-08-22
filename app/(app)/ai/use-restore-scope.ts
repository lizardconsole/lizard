"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useConnection } from "@/components/connections/use-connections";
import { request } from "@/lib/api-client";
import { userConnPrefKey } from "@/lib/query-keys";

interface RestoredScope {
  scope: string[];
  schemaScope: string[];
}

// Applies a reopened conversation's saved scope. Resolves the connection id
// independently of the caller's current scope so schemaScope is written
// straight to the right connection, rather than relying on the caller's own
// state to catch up first (state updates aren't synchronous).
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoredScope, connectionId, connectionName]);
}
