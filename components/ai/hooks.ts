"use client";

import { useConnPref } from "@/hooks/pref";
import { EMPTY_ARRAY } from "@/lib/empty";
import { useConnection, type ConnectionOption } from "@/components/connections/hooks";

export const SCHEMA_SCOPE_PREF_KEY = "schema.scope";

export interface LLMScopePrefs {
  singleConnection: string | null;
  singleConnectionInfo: ConnectionOption | null;
  schemaScope: string[];
  setSchemaScope(next: string[]): void;
}

export function useLLMScopePrefs(scope: string[]): LLMScopePrefs {
  const singleConnection = scope.length === 1 ? (scope[0] ?? null) : null;
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const connectionId = singleConnectionInfo?.id ?? null;

  const [schemaScope, setSchemaScope] = useConnPref<string[]>(connectionId ?? "", SCHEMA_SCOPE_PREF_KEY, EMPTY_ARRAY, {
    enabled: !!connectionId,
  });

  return { singleConnection, singleConnectionInfo, schemaScope, setSchemaScope };
}
