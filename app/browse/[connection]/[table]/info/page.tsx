"use client";

// /info and /customize merged into /schema (see schema/layout.tsx). Kept as a
// redirect so old links and bookmarks — including any `?tab=` deep link the
// sidebar menu used to produce — land on the matching section.
import { useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSchemaParam, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";

const TABS: Record<string, SchemaTab> = {
  columns: "columns",
  constraints: "constraints",
  relationships: "relationships",
  graph: "graph",
};

export default function LegacyInfoRedirect() {
  const params = useParams<{ connection: string; table: string }>();
  const schema = useSchemaParam();
  const tab = useSearchParams().get("tab");
  const router = useRouter();

  useEffect(() => {
    router.replace(
      schemaHref({
        connection: params.connection,
        schema,
        table: params.table,
        tab: (tab && TABS[tab]) || "columns",
      }),
    );
  }, [router, params.connection, params.table, schema, tab]);

  return null;
}
