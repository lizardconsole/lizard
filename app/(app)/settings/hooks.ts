"use client";

import type { EnabledOptions } from "@/lib/types/options";
import type { OwnedResourceCounts } from "@/lib/metadata/store";
import type { DBEngine } from "@/lib/types";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { config } from "@/config/client";
import { useConfirm } from "@/hooks/alert";
import { useRedirect } from "@/hooks/redirect";
import { useSignal } from "@/hooks/signal";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { CONNECTION_TAGS_QUERY_KEY } from "@/lib/query-keys";
import { UNSUPPORTED_FILE_MESSAGE, connectionFileExtension, type UploadedConnectionFile } from "@/lib/connection-files";
import type { ConnectionRow } from "./connection-form-state";
import type { UserRow } from "./users-tab";

const UPLOAD_URL = "/api/settings/connections/files";
const CONNECTION_QUERY_KEY = ["connections", "byId"] as const;
const CONNECTIONS_QUERY_KEY = ["connections"] as const;

export interface ConnectionFileUploadOptions {
  extension: string | null;
  onUploaded(file: UploadedConnectionFile): void;
}

export interface ConnectionsPage {
  rows: ConnectionRow[];
  total: number;
}

export interface UseConnectionsOptions {
  enabled?: boolean;
  q?: string;
  tags?: string[];
  limit?: number;
  offset?: number;
  engine?: DBEngine | null;
  team?: string | null;
}

export interface DeletableUser {
  id: string;
  email: string;
  name: string | null;
}

interface UserWithOwned {
  owned: OwnedResourceCounts;
}

function discard(key: string | null) {
  if (key) void request.del(UPLOAD_URL, undefined, { params: { key } }).catch(() => {});
}

export function useConnectionFileUpload({ extension, onUploaded }: ConnectionFileUploadOptions) {
  const [uploaded, setUploaded] = useState<UploadedConnectionFile | null>(null);
  const [uploading, setUploading] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const uploadSignal = useSignal();
  const onUploadedRef = useRef(onUploaded);
  const uncommittedKey = useRef<string | null>(null);

  useEffect(() => {
    onUploadedRef.current = onUploaded;
  });

  useEffect(() => () => discard(uncommittedKey.current), []);

  async function upload(file: File) {
    setError(null);
    const fileExtension = connectionFileExtension(file.name);
    if (!fileExtension) {
      setError(UNSUPPORTED_FILE_MESSAGE);
      return;
    }
    if (extension && fileExtension !== extension) {
      setError(`Replace it with another .${extension} file`);
      return;
    }

    const signal = uploadSignal();
    setUploading(file);
    setProgress(0);
    try {
      for await (const update of request.post.progress<UploadedConnectionFile>(UPLOAD_URL, file, {
        params: { filename: file.name },
        headers: { "Content-Type": file.type || "application/octet-stream" },
        signal,
      })) {
        if (update.type === "upload" && update.total > 0) setProgress(update.loaded / update.total);
        if (update.type === "done") {
          discard(uncommittedKey.current);
          uncommittedKey.current = update.body.key;
          setUploaded(update.body);
          onUploadedRef.current(update.body);
        }
      }
    } catch (e) {
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal.aborted) setUploading(null);
    }
  }

  function cancel() {
    uploadSignal.abort();
    setUploading(null);
  }

  function clear() {
    cancel();
    discard(uncommittedKey.current);
    uncommittedKey.current = null;
    setUploaded(null);
    setError(null);
  }

  function commit() {
    uncommittedKey.current = null;
  }

  return { uploaded, uploading, progress, error, upload, cancel, clear, commit };
}

export type ConnectionFileUpload = ReturnType<typeof useConnectionFileUpload>;

export function useConnectionTags(): string[] {
  const { data } = useQuery<string[]>({
    queryKey: CONNECTION_TAGS_QUERY_KEY,
    queryFn: ({ signal }) => request<string[]>("/api/connections/tags", { signal }),
  });
  return data ?? [];
}

useConnectionTags.key = CONNECTION_TAGS_QUERY_KEY;
useConnectionTags.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: CONNECTION_TAGS_QUERY_KEY });

export function useConnection(id: string | undefined, options?: EnabledOptions) {
  return useQuery<ConnectionRow>({
    queryKey: [...CONNECTION_QUERY_KEY, id],
    queryFn: ({ signal }) => request<ConnectionRow>(`/api/settings/connections/${id}`, { signal }),
    enabled: Boolean(id) && (options?.enabled ?? true),
  });
}

useConnection.key = CONNECTION_QUERY_KEY;
useConnection.invalidate = (qc: QueryClient, id?: string) =>
  qc.invalidateQueries({ queryKey: id ? [...CONNECTION_QUERY_KEY, id] : CONNECTION_QUERY_KEY });

export function useConnections(options?: UseConnectionsOptions) {
  const { enabled, q = "", tags = [], limit = config.DEFAULT_PAGE_SIZE, offset = 0, engine = null, team = null } = options ?? {};
  return useQuery<ConnectionsPage>({
    queryKey: [...CONNECTIONS_QUERY_KEY, q, tags, limit, offset, engine, team],
    queryFn: ({ signal }) =>
      request.page<ConnectionRow>("/api/settings/connections", {
        params: { q, tags, limit, offset, engine, team },
        signal,
      }),
    enabled: enabled ?? true,
  });
}

useConnections.key = CONNECTIONS_QUERY_KEY;
useConnections.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: CONNECTIONS_QUERY_KEY });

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
  const handedOver =
    owned.sharedDashboards > 0
      ? ` Their ${countOf(owned.sharedDashboards, "team or public dashboard")} go to a manager of the dashboard's teams, or to an admin.`
      : "";
  return `This can't be undone.${lost}${handedOver} Their shared saved filters go to a manager of their team, or to admins if there's none, and admins manage their shared saved views.`;
}

export interface UserDetail extends UserRow {
  isAdmin: boolean;
  lastSignInAt: string | null;
  owned?: OwnedResourceCounts;
}

export function useUserDetail(id: string, options?: EnabledOptions) {
  return useQuery<UserDetail>({
    queryKey: ["users", "detail", id],
    queryFn: async ({ signal }) => {
      const user = await request<Partial<UserDetail>>(`/api/users/${id}`, { signal });
      if (!user.teams) throw new Error("You can only open people in teams you manage");
      return user as UserDetail;
    },
    enabled: options?.enabled ?? true,
  });
}

export function useToggleUser(user: Pick<UserRow, "id" | "disabled">) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => request.patch(`/api/users/${user.id}`, { disabled: !user.disabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });
}

export interface DeleteUserOptions {
  redirectTo?: string;
}

export function useDeleteUser(user: DeletableUser, { redirectTo }: DeleteUserOptions = {}): () => Promise<void> {
  const qc = useQueryClient();
  const redirect = useRedirect();
  const confirmDelete = useConfirm({ confirmLabel: "Delete user", destructive: true });
  const del = useMutation({
    mutationFn: () => request.del(`/api/users/${user.id}`),
    onSuccess: async () => {
      if (redirectTo) await redirect(redirectTo);
      await qc.invalidateQueries({ queryKey: ["users"] });
    },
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
    if (!(await confirmDelete(`Delete "${displayName}"?`, { description: deletionSummary(owned) }))) return;
    del.mutate();
  };
}
