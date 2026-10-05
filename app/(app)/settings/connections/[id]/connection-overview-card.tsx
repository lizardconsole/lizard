import { Card } from "@/components/ui/card";
import type { ConnectionRow } from "../../connection-form-state";
import { DetailRow } from "./detail-row";

interface ConnectionOverviewCardProps {
  connection: ConnectionRow;
}

export function ConnectionOverviewCard({ connection }: ConnectionOverviewCardProps) {
  return (
    <Card className="p-4 gap-1">
      <p className="font-medium text-[14px] mb-1" style={{ color: "var(--foreground)" }}>
        Connection
      </p>
      <DetailRow label="Host">{connection.host}</DetailRow>
      <DetailRow label="Port">{connection.port}</DetailRow>
      <DetailRow label="Database">{connection.database}</DetailRow>
      <DetailRow label="Read user">{connection.readUser}</DetailRow>
      {connection.writeUser && <DetailRow label="Write user">{connection.writeUser}</DetailRow>}
      <DetailRow label="SSL">{connection.ssl ? "Enabled" : "Disabled"}</DetailRow>
      <DetailRow label="Access">{connection.hasWrite ? "Read and write" : "Read only"}</DetailRow>
      {connection.options && <DetailRow label="Options">{connection.options}</DetailRow>}
    </Card>
  );
}
