import { Card } from "@/components/ui/card";
import { hasHeaderRow, parseFileOptions } from "@/lib/connection-files";
import type { ConnectionRow } from "../../connection-form-state";
import { DetailRow } from "./detail-row";

interface ConnectionOverviewCardProps {
  connection: ConnectionRow;
}

function FileDetails({ connection }: ConnectionOverviewCardProps) {
  const { filename, header } = parseFileOptions(connection.options);
  return (
    <>
      <DetailRow label="File">{filename ?? connection.database}</DetailRow>
      <DetailRow label="Stored as">{connection.host}</DetailRow>
      {hasHeaderRow(connection.host) && <DetailRow label="Header row">{header ? "First row is column names" : "None"}</DetailRow>}
      <DetailRow label="Access">Read only</DetailRow>
    </>
  );
}

function ServerDetails({ connection }: ConnectionOverviewCardProps) {
  return (
    <>
      <DetailRow label="Host">{connection.host}</DetailRow>
      <DetailRow label="Port">{connection.port}</DetailRow>
      <DetailRow label="Database">{connection.database}</DetailRow>
      <DetailRow label="Read user">{connection.readUser}</DetailRow>
      {connection.writeUser && <DetailRow label="Write user">{connection.writeUser}</DetailRow>}
      <DetailRow label="SSL">{connection.ssl ? "Enabled" : "Disabled"}</DetailRow>
      <DetailRow label="Access">{connection.hasWrite ? "Read and write" : "Read only"}</DetailRow>
      {connection.options && <DetailRow label="Options">{connection.options}</DetailRow>}
    </>
  );
}

export function ConnectionOverviewCard({ connection }: ConnectionOverviewCardProps) {
  return (
    <Card className="p-4 gap-1">
      <p className="font-medium text-[14px] mb-1" style={{ color: "var(--foreground)" }}>
        Connection
      </p>
      {connection.engine === "duckdb" ? <FileDetails connection={connection} /> : <ServerDetails connection={connection} />}
    </Card>
  );
}
