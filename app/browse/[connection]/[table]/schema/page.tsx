"use client";

// /schema itself isn't a section — Columns is the one everybody wants first.
// Deliberately reads the route params directly instead of useSchemaTab: this
// page only builds a URL, and resolving the table's meta first would mean
// waiting on the catalog fetch just to redirect.
import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSchemaParam, schemaHref } from "@/components/browse/use-schema-param";

export default function SchemaIndex() {
  const { connection, table } = useParams<{ connection: string; table: string }>();
  const schema = useSchemaParam();
  const router = useRouter();

  useEffect(() => {
    router.replace(schemaHref({ connection, schema, table, tab: "columns" }));
  }, [router, connection, schema, table]);

  return null;
}
