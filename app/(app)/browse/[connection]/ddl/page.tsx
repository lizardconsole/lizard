"use client";

import type { ConnectionParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import { useConnection } from "@/components/connections/hooks";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DBMLDiagram } from "@/components/ai/dbml-diagram";
import { createQuerySchema } from "@/hooks/query-schema";
import { copyText } from "@/lib/clipboard";
import { request } from "@/lib/request";

const DDL_TABS = ["dbml", "diagram"] as const;
type DDLTab = (typeof DDL_TABS)[number];

const useDDLParams = createQuerySchema({
  tab: z.enum(DDL_TABS).catch("dbml"),
});

const COPIED_RESET_MS = 1500;

function downloadText(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

interface DBMLViewProps {
  dbml: string;
  filename: string;
}

function DBMLView({ dbml, filename }: DBMLViewProps) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!(await copyText(dbml))) return;
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_RESET_MS);
  }

  return (
    <div className="relative rounded-lg border border-border bg-card">
      <div className="absolute top-2 right-2 flex gap-1">
        <Button size="sm" variant="secondary" onClick={copy}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => downloadText(dbml, filename)}>
          <Download className="size-3.5" />
          Download
        </Button>
      </div>
      <pre className="code max-h-[calc(100vh-14rem)] overflow-auto p-4 pr-48 text-[12.5px] leading-relaxed whitespace-pre">{dbml}</pre>
    </div>
  );
}

export default function DDLPage() {
  const { connection } = useParams<ConnectionParams>();
  const { connection: conn, isLoading: connLoading } = useConnection(connection);
  const [{ tab }, setParams] = useDDLParams();
  const {
    data: dbml,
    isLoading,
    error,
  } = useQuery<string>({
    queryKey: ["connection-dbml", connection],
    queryFn: ({ signal }) => request.text(`/api/connections/${encodeURIComponent(connection)}/dbml`, { signal }),
    enabled: !!conn,
  });

  if (connLoading) return <div className="container text-[13px] text-muted-foreground">Loading…</div>;
  if (!conn) return <div className="container text-[13px]">Connection &quot;{connection}&quot; not found.</div>;

  return (
    <div className="container">
      <Breadcrumbs
        className="mb-5"
        items={[{ label: "Home", link: "/" }, { label: conn.label, link: `/browse/${encodeURIComponent(conn.name)}` }, { label: "DDL" }]}
      />
      <h1 className="text-xl font-semibold mb-1">{conn.label} — DDL</h1>
      <p className="text-[13px] mb-4 text-muted-foreground">
        Built from Lizard&apos;s catalog: tables, columns, keys, indexes and relationships, including virtual ones.
      </p>

      <Tabs value={tab} onValueChange={(next) => setParams({ tab: next as DDLTab })} className="mb-4">
        <TabsList>
          <TabsTrigger value="dbml">DBML</TabsTrigger>
          <TabsTrigger value="diagram">ER Diagram</TabsTrigger>
        </TabsList>
      </Tabs>

      {isLoading && <p className="text-[13px] text-muted-foreground">Loading schema…</p>}
      {error && <p className="text-[13px] text-destructive">{error.message}</p>}
      {dbml !== undefined && tab === "dbml" && <DBMLView dbml={dbml} filename={`${conn.name}.dbml`} />}
      {dbml !== undefined && tab === "diagram" && <DBMLDiagram dbml={[dbml]} height="calc(100vh - 14rem)" />}
    </div>
  );
}
