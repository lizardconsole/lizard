"use client";

import { useMemo } from "react";
import { useConnPref } from "@/hooks/pref";
import { EMPTY_ARRAY } from "@/lib/utils";
import { useConnection, useConnections, type ConnectionOption } from "@/components/connections/use-connections";
import { genKey } from "@/lib/gen-key";

export interface AiScopePrefs {
  singleConnection: string | null;
  singleConnectionInfo: ConnectionOption | null;
  scopeIds: string[];
  schemaScope: string[];
  setSchemaScope(next: string[]): void;
  autoDetectRelations: boolean;
  setAutoDetectRelations(next: boolean): void;
  expandScope: boolean;
  setExpandScope(next: boolean): void;
}

export function useAiScopePrefs(scope: string[]): AiScopePrefs {
  const singleConnection = scope.length === 1 ? (scope[0] ?? null) : null;
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const connectionId = singleConnectionInfo?.id ?? null;

  const { data: connectionOptions } = useConnections();
  const scopeIds = useMemo(
    () => scope.map((name) => connectionOptions.find((c) => c.name === name)?.id ?? name),
    [scope, connectionOptions],
  );

  const [schemaScope, setSchemaScope] = useConnPref<string[]>(connectionId ?? "", "schema.scope", EMPTY_ARRAY, {
    enabled: !!connectionId,
  });

  const [autoDetectRelations, setAutoDetectRelations] = useConnPref<boolean>(
    connectionId ?? "",
    genKey("auto.detect.relations", schemaScope.toSorted().join(",")),
    false,
    { enabled: !!connectionId },
  );

  const [expandScope, setExpandScope] = useConnPref<boolean>(
    connectionId ?? "",
    genKey("expand.scope", schemaScope.toSorted().join(",")),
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
