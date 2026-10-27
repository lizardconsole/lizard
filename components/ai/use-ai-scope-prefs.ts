"use client";

import { useConnPref } from "@/hooks/pref";
import { EMPTY_ARRAY } from "@/lib/utils";
import { useConnection, useConnectionsByName, type ConnectionOption } from "@/components/connections/use-connections";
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

  const byName = useConnectionsByName(scope);
  const scopeIds = scope.map((name) => byName.get(name)?.id ?? name);

  const [schemaScope, setSchemaScope] = useConnPref<string[]>(connectionId ?? "", "schema.scope", EMPTY_ARRAY, {
    enabled: !!connectionId,
  });

  const [autoDetectRelations, setAutoDetectRelations] = useConnPref<boolean>(
    connectionId ?? "",
    genKey("auto.detect.relations", schemaScope),
    false,
    { enabled: !!connectionId },
  );

  const [expandScope, setExpandScope] = useConnPref<boolean>(connectionId ?? "", genKey("expand.scope", schemaScope), false, {
    enabled: !!connectionId,
  });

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
