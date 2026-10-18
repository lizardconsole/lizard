"use client";

import { useMemo } from "react";
import { useParams } from "next/navigation";
import type { ConnectionTableParams } from "@/lib/types/route";

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function useConnectionTableParams(): ConnectionTableParams {
  const params = useParams<ConnectionTableParams>();
  return useMemo(() => ({ ...params, connection: decode(params.connection), table: decode(params.table) }), [params]);
}
