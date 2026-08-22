"use client";

import { useConnPref } from "@/hooks/use-pref";

export interface AiScopePrefs {
  schemaScope: string[];
  setSchemaScope: (next: string[]) => void;
  autoDetectRelations: boolean;
  setAutoDetectRelations: (next: boolean) => void;
}

// Shared between the Ask AI page and the dashboard AI panel builder.
// connectionId must be connections.id, not the display name — user_conn_prefs
// FKs on it, so a name would silently fail to save.
export function useAiScopePrefs(scope: string[], connectionId: string | null): AiScopePrefs {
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

  return { schemaScope, setSchemaScope, autoDetectRelations, setAutoDetectRelations };
}
