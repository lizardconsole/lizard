"use client";

// See info/page.tsx — /customize is now /schema/<tab>/edit. The old Grid tab
// folded into Settings (default sort is a table-level setting), so both land
// on the same place.
import { useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSchemaParam, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";

const TABS: Record<string, SchemaTab> = {
  settings: "settings",
  grid: "settings",
  columns: "columns",
  relationships: "relationships",
  views: "views",
};

export default function LegacyCustomizeRedirect() {
  const params = useParams<{ connection: string; table: string }>();
  const schema = useSchemaParam();
  const tab = useSearchParams().get("tab");
  const router = useRouter();

  useEffect(() => {
    const target = (tab && TABS[tab]) || "settings";
    router.replace(
      schemaHref({
        connection: params.connection,
        schema,
        table: params.table,
        tab: target,
        // Views has no edit twin — it's an editor already.
        edit: target !== "views",
      }),
    );
  }, [router, params.connection, params.table, schema, tab]);

  return null;
}
