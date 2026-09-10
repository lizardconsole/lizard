"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { tagChipStyle } from "@/lib/data/tag-colors";
import { TeamMembersEditor } from "../../team-members-modal";
import { ConnectionGrantsEditor } from "../../access-grants-editor";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";

const TEAMS_QUERY_KEY = ["teams"] as const;

function saveFooter({ dirty, save }: { dirty: boolean; save: () => Promise<void> }) {
  return (
    <div className="mt-auto flex justify-end pt-2">
      <AsyncButton disabled={!dirty} onClick={save}>
        Save
      </AsyncButton>
    </div>
  );
}

interface TeamRow {
  id: string;
  name: string;
  tags: string[];
}

export default function TeamDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { isAdmin, loading } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/teams" });

  const { data: team, isLoading } = useQuery<TeamRow>({
    queryKey: ["teams", "byId", id],
    queryFn: ({ signal }) => request<TeamRow>(`/api/teams/${id}`, { signal }),
    enabled: isAdmin,
  });

  const confirmDelete = useConfirm({
    description: "Members lose whatever connections and dashboards this team granted them. This can't be undone.",
    confirmLabel: "Delete team",
  });

  const del = useMutation({
    mutationFn: () => request.del(`/api/teams/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY });
      router.push("/settings/teams");
    },
  });

  if (loading || !isAdmin) return null;

  return (
    <div className="container">
      <div className="space-y-2">
        {isLoading || !team ? (
          <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            Loading…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">{team.name}</h2>
                {team.tags.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    {team.tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="shrink-0" style={tagChipStyle(tag)}>
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  nativeButton={false}
                  render={<Link href={`/settings/teams/${team.id}/edit`} />}
                >
                  <Pencil className="size-3.5" />
                  Edit
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  style={{ color: "var(--destructive)" }}
                  onClick={async () => {
                    if (!(await confirmDelete(`Delete "${team.name}"?`))) return;
                    del.mutate();
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <Card className="flex flex-col gap-3 p-4">
                <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
                  Members
                </p>
                <TeamMembersEditor teamId={team.id} invalidateQueryKey={[...TEAMS_QUERY_KEY]} footer={saveFooter} />
              </Card>

              <Card className="flex flex-col gap-3 p-4">
                <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
                  Connection access
                </p>
                <ConnectionGrantsEditor
                  basePath={`/api/teams/${team.id}/grants`}
                  invalidateQueryKey={[...TEAMS_QUERY_KEY]}
                  footer={saveFooter}
                />
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
