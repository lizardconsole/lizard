"use client";

import { useConnectionLookup } from "@/components/connections/hooks";

interface ConnectionsUsedBadgeProps {
  connections: string[];
}

export function ConnectionsUsedBadge({ connections }: ConnectionsUsedBadgeProps) {
  const { byName } = useConnectionLookup(connections);
  if (connections.length === 0) return null;
  return (
    <span className="tag" title={connections.map((key) => byName.get(key)?.name ?? key).join(", ")}>
      {connections.length} connection{connections.length === 1 ? "" : "s"}
    </span>
  );
}
