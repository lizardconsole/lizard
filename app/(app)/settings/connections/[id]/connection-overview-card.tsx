import { Card } from "@/components/ui/card";
import { hasHeaderRow, parseFileOptions } from "@/lib/connection-files";
import { storageUrlLabel } from "@/lib/data-storage/location-rules";
import type { ConnectionRow } from "../../connection-form-state";
import { DetailRow } from "./detail-row";

interface ConnectionOverviewCardProps {
  connection: ConnectionRow;
}

function FileDetails({ connection }: ConnectionOverviewCardProps) {
  const { filename, headerRow } = parseFileOptions(connection.options);
  return (
    <>
      <DetailRow label="File">{filename ?? connection.database}</DetailRow>
      <DetailRow label="Stored as">{storageUrlLabel(connection.host)}</DetailRow>
      {hasHeaderRow(connection.host) && <DetailRow label="Column names">{headerRow > 0 ? `Row ${headerRow}` : "None"}</DetailRow>}
    </>
  );
}

function ServerDetails({ connection }: ConnectionOverviewCardProps) {
  return (
    <>
      <DetailRow label="Address">{connection.port ? `${connection.host}:${connection.port}` : connection.host}</DetailRow>
      <DetailRow label="Database">{connection.database}</DetailRow>
      <DetailRow label="Reads as">{connection.readUser}</DetailRow>
      {connection.writeUser && <DetailRow label="Writes as">{connection.writeUser}</DetailRow>}
      {connection.options && <DetailRow label="Options">{connection.options}</DetailRow>}
    </>
  );
}

export function ConnectionOverviewCard({ connection }: ConnectionOverviewCardProps) {
  return (
    <Card className="gap-0 p-5">
      <h3 className="mb-1 text-[14px] font-semibold">Connection</h3>
      <dl className="divide-y">
        {connection.engine === "duckdb" ? <FileDetails connection={connection} /> : <ServerDetails connection={connection} />}
      </dl>
    </Card>
  );
}
