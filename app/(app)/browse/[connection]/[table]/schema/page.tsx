"use client";

import type { ConnectionTableParams } from "@/lib/types/route";
import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { useSchemaParam, schemaHref } from "@/components/browse/use-schema-param";

export default function SchemaIndex() {
  const { connection, table } = useParams<ConnectionTableParams>();
  const schema = useSchemaParam();
  const router = useRouter();

  useEffect(() => {
    router.replace(schemaHref({ connection, schema, table, tab: "columns" }));
  }, [router, connection, schema, table]);

  return null;
}
