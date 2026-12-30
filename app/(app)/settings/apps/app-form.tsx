"use client";

import type { CreatedResponse } from "@/lib/types/route";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { APP_MAX_CONNECTIONS, APP_ROLES, type AppDetail, type AppRole } from "@/lib/types/app";
import { request } from "@/lib/request";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/button";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { Card } from "@/components/ui/card";
import { DataSelect } from "@/components/ui/data-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApps } from "./hooks";

interface AppFormProps {
  app?: AppDetail;
}

interface AppFormState {
  name: string;
  role: AppRole;
  connections: string[];
}

const ROLE_LABELS: Record<AppRole, string> = { reader: "Reader", editor: "Editor" };

const ROLE_DESCRIPTIONS: Record<AppRole, string> = {
  reader: "Can browse tables, run read-only queries and view dashboards.",
  editor: "Can also create and edit dashboards. The ones it creates are private.",
};

function formFrom(app: AppDetail | undefined): AppFormState {
  if (!app) return { name: "", role: "reader", connections: [] };
  return { name: app.name, role: app.role, connections: app.connections };
}

export function AppForm({ app }: AppFormProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const [form, setForm] = useState<AppFormState>(() => formFrom(app));

  const canEdit = isAdmin || !!user?.teams.some((t) => t.role !== "reader");
  const roles = APP_ROLES.filter((role) => role === "reader" || canEdit || app?.role === role);

  const canSubmit = form.name.trim() !== "" && form.connections.length > 0;

  function update(patch: Partial<AppFormState>) {
    setForm((f) => ({ ...f, ...patch }));
  }

  async function submit(): Promise<string> {
    if (!app) return (await request.post<CreatedResponse>("/api/apps", form)).id;
    await request.patch(`/api/apps/${app.id}`, form);
    return app.id;
  }

  async function save() {
    const id = await submit();
    await useApps.invalidate(qc);
    toast(`Saved "${form.name.trim()}"`);
    router.push(`/settings/apps/${id}`);
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <FieldGroup>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_16rem] gap-3">
            <Field>
              <FieldLabel htmlFor="app-name">Name</FieldLabel>
              <Input
                id="app-name"
                value={form.name}
                maxLength={100}
                onChange={(e) => update({ name: e.target.value })}
                placeholder="Weekly report script"
              />
            </Field>
            <Field>
              <FieldLabel>Role</FieldLabel>
              <DataSelect
                items={roles}
                value={form.role}
                onChange={(role) => role && update({ role })}
                getValue={(role) => role}
                getLabel={(role) => ROLE_LABELS[role]}
                className="w-full"
              />
            </Field>
          </div>
          <p className="text-[12px] text-muted-foreground">
            {ROLE_DESCRIPTIONS[form.role]} An app can never do more than its owner, change table rows, or manage users, teams and
            connections.
          </p>
          <Field>
            <FieldLabel>Connections</FieldLabel>
            <ConnectionsPicker value={form.connections} onChange={(connections) => update({ connections })} max={APP_MAX_CONNECTIONS} />
          </Field>
        </FieldGroup>
      </Card>

      <div className="flex items-center gap-2">
        <Button onClick={save} disabled={!canSubmit}>
          {app ? "Save app" : "Create app"}
        </Button>
        <Button variant="ghost" onClick={() => router.push(app ? `/settings/apps/${app.id}` : "/settings/apps")}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
