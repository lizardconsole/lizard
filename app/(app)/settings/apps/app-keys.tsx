"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Plus } from "lucide-react";
import {
  APP_KEY_EXPIRY_DAYS,
  DEFAULT_APP_KEY_EXPIRY_DAYS,
  type AppDetail,
  type AppKeyExpiryDays,
  type AppKeySummary,
  type CreatedAppKey,
} from "@/lib/types/app";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";
import { useCopy } from "@/hooks/copy";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import { Card } from "@/components/ui/card";
import { DataSelect } from "@/components/ui/data-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApps } from "./hooks";

interface AppKeysProps {
  app: AppDetail;
  canCreate: boolean;
}

interface AppKeyRowProps {
  appId: string;
  appKey: AppKeySummary;
}

interface NewKeyDialogProps {
  appId: string;
  onClose(): void;
}

interface CopyFieldProps {
  label: string;
  value: string;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });
}

function keyStatus(key: AppKeySummary): string {
  const expired = Date.parse(key.expiresAt) <= Date.now();
  const expiry = `${expired ? "Expired" : "Expires"} ${formatDate(key.expiresAt)}`;
  const used = key.lastUsedAt ? `Last used ${formatDate(key.lastUsedAt)}` : "Never used";
  return `${expiry} · ${used}`;
}

function CopyField({ label, value }: CopyFieldProps) {
  const [copyState, copy] = useCopy();
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded-md bg-muted px-2.5 py-1.5 text-[12px] break-all">{value}</code>
        <Button variant="outline" size="icon-sm" aria-label={`Copy ${label}`} onClick={() => copy(value)}>
          {copyState === copy.state.Copied ? <Check /> : <Copy />}
        </Button>
      </div>
    </Field>
  );
}

function NewKeyDialog({ appId, onClose }: NewKeyDialogProps) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [days, setDays] = useState<AppKeyExpiryDays>(DEFAULT_APP_KEY_EXPIRY_DAYS);
  const [secret, setSecret] = useState<string | null>(null);

  async function create() {
    const created = await request.post<CreatedAppKey>(`/api/apps/${appId}/keys`, { name, expiresInDays: days });
    setSecret(created.secret);
    await useApps.invalidate(qc);
  }

  if (secret) {
    return (
      <Dialog
        open
        onOpenChange={(open) => !open && onClose()}
        size="md"
        title="Copy your key"
        description="The secret is shown only once. Store it somewhere safe."
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <FieldGroup>
          <CopyField label="App ID" value={appId} />
          <CopyField label="Secret" value={secret} />
          <CopyField label="Try it" value={`curl -u ${appId}:${secret} ${window.location.origin}/api/connections`} />
        </FieldGroup>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New key"
      footer={
        <Button onClick={create} disabled={name.trim() === ""}>
          Create key
        </Button>
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="app-key-name">Name</FieldLabel>
          <Input id="app-key-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Production server" />
        </Field>
        <Field>
          <FieldLabel>Expires after</FieldLabel>
          <DataSelect
            items={[...APP_KEY_EXPIRY_DAYS]}
            value={days}
            onChange={(d) => d && setDays(d)}
            getValue={(d) => String(d)}
            getLabel={(d) => `${d} days`}
            className="w-full"
          />
        </Field>
      </FieldGroup>
    </Dialog>
  );
}

function AppKeyRow({ appId, appKey }: AppKeyRowProps) {
  const qc = useQueryClient();
  const confirmDelete = useConfirm({ confirmLabel: "Delete key", destructive: true });

  async function remove() {
    const description = "Anything using this key stops working right away.";
    if (!(await confirmDelete(`Delete "${appKey.name}"?`, { description }))) return;
    await request.del(`/api/apps/${appId}/keys/${appKey.id}`);
    await useApps.invalidate(qc);
  }

  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium">{appKey.name}</span>
          <code className="text-[12px] text-muted-foreground">…{appKey.hint}</code>
        </div>
        <p className="text-[12px] text-muted-foreground">{keyStatus(appKey)}</p>
      </div>
      <Button variant="ghost" size="sm" onClick={remove}>
        Delete
      </Button>
    </div>
  );
}

export function AppKeys({ app, canCreate }: AppKeysProps) {
  const [creating, setCreating] = useState(false);

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-[13px] font-medium">Keys</h3>
        {canCreate && (
          <Button size="sm" icon={Plus} onClick={() => setCreating(true)}>
            New key
          </Button>
        )}
      </div>
      <Card className="gap-0 divide-y p-0">
        {app.keys.length === 0 && <p className="p-4 text-[13px] text-muted-foreground">No keys yet.</p>}
        {app.keys.map((key) => (
          <AppKeyRow key={key.id} appId={app.id} appKey={key} />
        ))}
      </Card>
      {creating && <NewKeyDialog appId={app.id} onClose={() => setCreating(false)} />}
    </section>
  );
}
