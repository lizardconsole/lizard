"use client";

import { useConnPref } from "@/hooks/use-pref";
import { useConnection, type ConnectionOption } from "@/components/connections/use-connections";

export interface AiScopePrefs {
  singleConnection: string | null;
  singleConnectionInfo: ConnectionOption | null;
  schemaScope: string[];
  setSchemaScope: (next: string[]) => void;
  autoDetectRelations: boolean;
  setAutoDetectRelations: (next: boolean) => void;
}

// Shared between the Ask AI page and the dashboard AI panel builder. Resolving
// the scope to a connection happens here, not in each caller: these prefs key
// off connections.id (user_conn_prefs FKs on it, so the display name would
// silently fail to save), and every caller needs the same single-connection
// name and engine back to decide whether to offer a schema picker.
export function useAiScopePrefs(scope: string[]): AiScopePrefs {
  const singleConnection = scope.length === 1 ? scope[0] : null;
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const connectionId = singleConnectionInfo?.id ?? null;

  const [schemaScope, setSchemaScope] = useConnPref<string[]>(connectionId ?? "", "schemaScope", [], {
    enabled: !!connectionId,
  });

  // Guessing relations only makes sense for a single connection; schema is
  // folded into the key since a different schema can warrant a different answer.
  const [autoDetectRelations, setAutoDetectRelations] = useConnPref<boolean>(
    connectionId ?? "",
    `autoDetectRelations.${schemaScope.toSorted().join(",")}`,
    false,
    { enabled: !!connectionId },
  );

  return {
    singleConnection,
    singleConnectionInfo,
    schemaScope,
    setSchemaScope,
    autoDetectRelations,
    setAutoDetectRelations,
  };
}
