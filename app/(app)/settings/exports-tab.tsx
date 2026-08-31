"use client";

// A user's own export job history — lets you come back for a large export
// after closing the dialog that started it (see components/export-dialog.tsx),
// cancel one from here instead of the originating dialog, and shows why one
// failed if it did. Scoped to the current user server-side (GET
// /api/exports), not admin-only.
import { request } from "@/lib/request";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Loader2, X, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { downloadExportedFile } from "@/lib/exports/download";

interface ExportJobSummary {
  id: string;
  connectionName: string;
  schema: string | null;
  table: string;
  format: "csv" | "json";
  rowLimit: number;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  rowCount: number | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
}

function StatusBadge({ status }: { status: ExportJobSummary["status"] }) {
  switch (status) {
    case "done":
      return (
        <Badge variant="secondary" className="text-success">
          done
        </Badge>
      );
    case "error":
      return <Badge variant="destructive">failed</Badge>;
    case "cancelled":
      return <Badge variant="secondary">cancelled</Badge>;
    case "running":
      return (
        <Badge variant="secondary">
          <Loader2 className="size-3 animate-spin" /> running
        </Badge>
      );
    default:
      return <Badge variant="secondary">queued</Badge>;
  }
}

export function ExportsTab() {
  const qc = useQueryClient();
  const { data: jobs, isPending } = useQuery<ExportJobSummary[]>({
    queryKey: ["export-jobs"],
    queryFn: ({ signal }) => request<ExportJobSummary[]>("/api/exports", { signal }),
    // Only keeps polling while something here could still change — a page
    // full of finished/failed jobs shouldn't refetch every couple seconds.
    refetchInterval: (query) => {
      const list = query.state.data as ExportJobSummary[] | undefined;
      return list?.some((j) => j.status === "queued" || j.status === "running") ? 2000 : false;
    },
  });

  async function cancel(jobId: string) {
    try {
      await request.post(`/api/exports/${jobId}/cancel`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not cancel the export");
      return;
    }
    qc.invalidateQueries({ queryKey: ["export-jobs"] });
  }

  async function remove(jobId: string) {
    try {
      await request.del(`/api/exports/${jobId}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not remove the export");
      return;
    }
    qc.invalidateQueries({ queryKey: ["export-jobs"] });
  }

  return (
    <div>
      <p className="text-[13px] mb-4" style={{ color: "var(--muted-foreground)" }}>
        Your table exports. A large export keeps running here even if you close the dialog that started it — come back
        to download it once it's done.
      </p>

      <Card className="p-0 overflow-x-auto scrollbar-thin w-full">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Table</TableHead>
              <TableHead>Format</TableHead>
              <TableHead>Rows</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {isPending &&
              Array.from({ length: 4 }, (_, i) => (
                <TableRow key={`skeleton-${i}`} aria-hidden>
                  <TableCell>
                    <Skeleton className="h-4 w-32" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-40" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-12" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-12" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-16 rounded-4xl" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-8" />
                  </TableCell>
                </TableRow>
              ))}
            {jobs?.map((j) => (
              <TableRow key={j.id}>
                <TableCell style={{ color: "var(--muted-foreground)" }}>{j.createdAt}</TableCell>
                <TableCell className="code">
                  {j.connectionName}
                  {j.schema ? `.${j.schema}` : ""}.{j.table}
                </TableCell>
                <TableCell className="uppercase text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
                  {j.format}
                </TableCell>
                <TableCell>{j.rowCount != null ? j.rowCount.toLocaleString() : "—"}</TableCell>
                <TableCell>
                  {j.status === "error" ? (
                    <span title={j.error ?? ""}>
                      <StatusBadge status={j.status} />
                    </span>
                  ) : (
                    <StatusBadge status={j.status} />
                  )}
                </TableCell>
                <TableCell>
                  {j.status === "done" && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="Download"
                      onClick={async () => {
                        const ok = await downloadExportedFile(j.id, `${j.connectionName}.${j.table}.${j.format}`);
                        if (!ok) toast.error("Already downloaded or expired");
                      }}
                    >
                      <Download className="size-3.5" />
                    </Button>
                  )}
                  {(j.status === "queued" || j.status === "running") && (
                    <Button variant="ghost" size="icon-sm" title="Cancel" onClick={() => cancel(j.id)}>
                      <X className="size-3.5" />
                    </Button>
                  )}
                  {(j.status === "done" || j.status === "error" || j.status === "cancelled") && (
                    <Button variant="destructive" size="icon-sm" title="Remove" onClick={() => remove(j.id)}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {!isPending && jobs?.length === 0 && (
          <p className="px-5 py-8 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            No exports yet — export a table from its browse page to see it here.
          </p>
        )}
      </Card>
    </div>
  );
}
