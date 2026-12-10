"use client";

import type { OwnedResourceCounts } from "@/lib/metadata/store";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";

export interface DeletableUser {
  id: string;
  email: string;
  name: string | null;
}

interface UserWithOwned {
  owned: OwnedResourceCounts;
}

function countOf(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function deletionSummary(owned: OwnedResourceCounts): string {
  const removed = [
    owned.privateDashboards > 0 && countOf(owned.privateDashboards, "private dashboard"),
    owned.privateViews > 0 && countOf(owned.privateViews, "private saved view"),
    owned.privateFilters > 0 && countOf(owned.privateFilters, "private saved filter"),
  ].filter((s): s is string => !!s);
  const lost = removed.length > 0 ? ` It also deletes their ${new Intl.ListFormat("en").format(removed)}.` : "";
  return `This can't be undone.${lost} Their shared saved filters go to a manager of their team, or to admins if there's none, and admins manage their shared saved views.`;
}

export function useDeleteUser(user: DeletableUser): () => Promise<void> {
  const qc = useQueryClient();
  const confirmDelete = useConfirm({ confirmLabel: "Delete user", destructive: true });
  const del = useMutation({
    mutationFn: () => request.del(`/api/users/${user.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
    onError: (e) => toast(e instanceof Error ? e.message : "Couldn't delete the user"),
  });

  return async function deleteUser() {
    const displayName = user.name || user.email;
    let owned: OwnedResourceCounts;
    try {
      ({ owned } = await request<UserWithOwned>(`/api/users/${user.id}`));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't load the user");
      return;
    }
    if (owned.sharedDashboards > 0) {
      toast(
        `${displayName} owns ${countOf(owned.sharedDashboards, "public dashboard")}. Change the owner in each dashboard's settings, or delete them, first.`,
      );
      return;
    }
    if (!(await confirmDelete(`Delete "${displayName}"?`, { description: deletionSummary(owned) }))) return;
    del.mutate();
  };
}
