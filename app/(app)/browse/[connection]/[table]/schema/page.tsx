"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useSchemaParam, schemaHref } from "@/components/browse/hooks";
import { useConnectionTableParams } from "../hooks";

export default function SchemaIndex() {
  const { connection, table } = useConnectionTableParams();
  const schema = useSchemaParam();
  const router = useRouter();

  useEffect(() => {
    router.replace(schemaHref({ connection, schema, table, tab: "columns" }));
  }, [router, connection, schema, table]);

  return null;
}
