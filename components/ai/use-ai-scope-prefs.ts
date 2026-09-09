"use client";

import { useConnPref } from "@/hooks/use-pref";
import { useConnection, useConnections, type ConnectionOption } from "@/components/connections/use-connections";
import { prefKey } from "@/lib/scope-pref-keys";

export interface AiScopePrefs {
  singleConnection: string | null;
  singleConnectionInfo: ConnectionOption | null;
  scopeIds: string[];
  schemaScope: string[];
  setSchemaScope: (next: string[]) => void;
  autoDetectRelations: boolean;
  setAutoDetectRelations: (next: boolean) => void;
  expandScope: boolean;
  setExpandScope: (next: boolean) => void;
}

export function useAiScopePrefs(scope: string[]): AiScopePrefs {
  const singleConnection = scope.length === 1 ? scope[0] : null;
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const connectionId = singleConnectionInfo?.id ?? null;

  const { data: connectionOptions } = useConnections();
  const scopeIds = scope.map((name) => connectionOptions.find((c) => c.name === name)?.id ?? name);

  const [schemaScope, setSchemaScope] = useConnPref<string[]>(connectionId ?? "", "schema.scope", [], {
    enabled: !!connectionId,
  });

  // Guessing relations only makes sense for a single connection; schema is
  // folded into the key since a different schema can warrant a different answer.
  const [autoDetectRelations, setAutoDetectRelations] = useConnPref<boolean>(
    connectionId ?? "",
    prefKey("auto.detect.relations", schemaScope.toSorted().join(",")),
    false,
    { enabled: !!connectionId },
  );

  const [expandScope, setExpandScope] = useConnPref<boolean>(
    connectionId ?? "",
    prefKey("expand.scope", schemaScope.toSorted().join(",")),
    false,
    { enabled: !!connectionId },
  );

  return {
    singleConnection,
    singleConnectionInfo,
    scopeIds,
    schemaScope,
    setSchemaScope,
    autoDetectRelations,
    setAutoDetectRelations,
    expandScope,
    setExpandScope,
  };
}
