"use client";

import { request } from "@/lib/request";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useDebounced } from "@/hooks/use-debounced";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxList,
  ComboboxItem,
  ComboboxEmpty,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
} from "@/components/ui/combobox";

export interface UserOption {
  id: string;
  email: string;
  name: string | null;
}

async function fetchUserById(id: string, signal?: AbortSignal): Promise<UserOption | null> {
  const res = await fetch(`/api/users/${encodeURIComponent(id)}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to load user");
  return res.json();
}

export function useUser(id: string | undefined) {
  const query = useQuery<UserOption | null>({
    queryKey: ["users", "byId", id ?? ""],
    queryFn: ({ signal }) => fetchUserById(id!, signal),
    enabled: !!id,
  });
  return { user: query.data ?? null, isLoading: query.isLoading };
}

function initialsFor(name: string | null, email: string): string {
  const source = name?.trim() || email;
  return source
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function UserAvatar({
  user,
  size = "sm",
  className,
}: {
  user: Pick<UserOption, "name" | "email">;
  size?: "sm" | "default" | "lg";
  className?: string;
}) {
  return (
    <Avatar size={size} className={className}>
      <AvatarFallback className="bg-primary/10 text-primary font-bold">
        {initialsFor(user.name, user.email)}
      </AvatarFallback>
    </Avatar>
  );
}

// Stacked, not inline: the popup is only as wide as its anchor, so the parens
// form cropped mid-word.
function UserLabel({ user }: { user: UserOption }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <UserAvatar user={user} />
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <span className="w-full truncate">{user.email}</span>
        {user.name && <span className="w-full truncate text-[11px] text-muted-foreground">{user.name}</span>}
      </span>
    </span>
  );
}

export interface UserComboboxProps {
  value: UserOption | null;
  onChange: (user: UserOption | null) => void;
  placeholder?: string;
  className?: string;
  excludeIds?: ReadonlySet<string>;
}

export function UserCombobox({ value, onChange, placeholder = "Any user…", className, excludeIds }: UserComboboxProps) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: users = [], isFetching } = useQuery<UserOption[]>({
    queryKey: ["users", "search", debounced],
    queryFn: ({ signal }) =>
      request<UserOption[]>("/api/users/search", { params: { q: debounced, limit: 20 }, signal }),
    enabled: open,
  });
  const loading = useDebounced(isFetching, 250);

  const items = useMemo(() => {
    if (!excludeIds?.size) return users;
    return users.filter((u) => u.id === value?.id || !excludeIds.has(u.id));
  }, [users, excludeIds, value?.id]);

  return (
    <Combobox<UserOption>
      items={items}
      value={value}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={onChange}
      inputValue={open ? search : (value?.email ?? "")}
      onInputValueChange={setSearch}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSearch("");
      }}
      filter={null}
      autoHighlight
      itemToStringLabel={(u) => u.email}
    >
      <ComboboxInput placeholder={placeholder} className={className} showClear>
        {loading && (
          <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </ComboboxInput>
      <ComboboxContent>
        <ComboboxEmpty>No matching users</ComboboxEmpty>
        <ComboboxList>
          {(u: UserOption) => (
            <ComboboxItem key={u.id} value={u}>
              <UserLabel user={u} />
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export function UsersCombobox({
  value,
  onChange,
  placeholder = "Search users…",
  className,
}: {
  value: UserOption[];
  onChange: (users: UserOption[]) => void;
  placeholder?: string;
  className?: string;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);

  const { data: found = [], isFetching } = useQuery<UserOption[]>({
    queryKey: ["users", "search", debounced],
    queryFn: ({ signal }) =>
      request<UserOption[]>("/api/users/search", { params: { q: debounced, limit: 20 }, signal }),
    enabled: open,
  });
  const loading = useDebounced(isFetching, 250);

  // Already-selected users stay in `items` so they still render as chips
  // even once the current search no longer returns them.
  const items = [...value, ...found.filter((u) => !value.some((v) => v.id === u.id))];

  return (
    <div className={className}>
      <Combobox<UserOption, true>
        multiple
        autoHighlight
        items={items}
        value={value}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onValueChange={(next) => {
          onChange(next);
          setSearch("");
        }}
        inputValue={search}
        onInputValueChange={setSearch}
        open={open}
        onOpenChange={setOpen}
        filter={null}
      >
        <ComboboxChips>
          {value.map((u) => (
            <ComboboxChip key={u.id}>{u.email}</ComboboxChip>
          ))}
          <ComboboxChipsInput placeholder={value.length ? "" : placeholder} />
        </ComboboxChips>
        {loading && (
          <Loader2 className="pointer-events-none absolute top-2.5 right-2 size-3.5 animate-spin text-muted-foreground" />
        )}
        <ComboboxContent className="w-full min-w-55">
          <ComboboxEmpty className="py-2 text-xs text-muted-foreground text-center">No matching users</ComboboxEmpty>
          <ComboboxList>
            {(u: UserOption) => (
              <ComboboxItem key={u.id} value={u}>
                <UserLabel user={u} />
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}
