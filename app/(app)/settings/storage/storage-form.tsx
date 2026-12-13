"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { FolderSearch, Loader2, TriangleAlert } from "lucide-react";
import { STORAGE_PROVIDERS, STORAGE_PROVIDER_LABELS, type StorageProvider, type StorageSummary, type StorageUrlStyle } from "@/lib/types";
import { request } from "@/lib/request";
import { useOnceWhen } from "@/hooks/state";
import { useRedirect } from "@/hooks/redirect";
import { slugify } from "@/lib/slug";
import { useConfirm } from "@/hooks/alert";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataSelect } from "@/components/ui/data-select";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { NO_AUTOFILL, NO_PASSWORD_AUTOFILL } from "../no-autofill";
import { useDataRoot, useStorage, useStorages } from "./use-storages";

interface StorageFormProps {
  id?: string | undefined;
}

interface StorageFormState {
  name: string;
  label: string;
  provider: StorageProvider;
  location: string;
  region: string;
  endpoint: string;
  urlStyle: StorageUrlStyle | null;
  keyId: string;
  secret: string;
  connectionString: string;
}

interface TestResult {
  files: string[];
}

const URL_STYLES: StorageUrlStyle[] = ["path", "vhost"];

const LOCATION_PLACEHOLDERS: Record<StorageProvider, string> = {
  s3: "s3://my-bucket/",
  gcs: "gs://my-bucket/",
  azure: "az://my-container/",
  local: "./files (optional)",
};

const EMPTY_FORM: StorageFormState = {
  name: "",
  label: "",
  provider: "s3",
  location: "",
  region: "",
  endpoint: "",
  urlStyle: null,
  keyId: "",
  secret: "",
  connectionString: "",
};

function formFrom(storage: StorageSummary): StorageFormState {
  return {
    ...EMPTY_FORM,
    name: storage.name,
    label: storage.label ?? "",
    provider: storage.provider,
    location: storage.location,
    region: storage.options.region ?? "",
    endpoint: storage.options.endpoint ?? "",
    urlStyle: storage.options.urlStyle ?? null,
    keyId: storage.keyId ?? "",
  };
}

function payload(form: StorageFormState) {
  return {
    name: form.name.trim(),
    label: form.label.trim() || undefined,
    provider: form.provider,
    location: form.location.trim(),
    options: {
      region: form.region.trim() || undefined,
      endpoint: form.endpoint.trim() || undefined,
      urlStyle: form.urlStyle ?? undefined,
    },
    secret: {
      keyId: form.keyId.trim() || undefined,
      secret: form.secret || undefined,
      connectionString: form.connectionString || undefined,
    },
  };
}

export function StorageForm({ id }: StorageFormProps) {
  const router = useRouter();
  const redirect = useRedirect();
  const qc = useQueryClient();
  const [nameEdited, setNameEdited] = useState(!!id);
  const confirmDelete = useConfirm({ confirmLabel: "Delete storage", destructive: true });
  const { data: existing, error: loadError } = useStorage(id);
  const [form, setForm] = useState<StorageFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { data: dataRoot } = useDataRoot(form.provider === "local");

  useOnceWhen(!!existing, existing?.id, () => existing && setForm(formFrom(existing)));

  if (loadError)
    return (
      <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
        {loadError.message}
      </p>
    );
  if (id && !existing) return <Skeleton className="h-64 rounded-lg" />;

  function update(patch: Partial<StorageFormState>) {
    setForm((f) => ({ ...f, ...patch }));
    setTest(null);
    setTestError(null);
    setFormError(null);
  }

  const savedSecret = existing?.hasSecret && existing.provider === form.provider;
  const secretPlaceholder = savedSecret ? "Saved — leave blank to keep" : "";
  const localBlocked = form.provider === "local" && dataRoot !== undefined && dataRoot.root === null;
  const hasLocation = form.provider === "local" || form.location.trim() !== "";
  const canSubmit = form.name.trim() !== "" && hasLocation && !localBlocked;

  async function runTest() {
    setTesting(true);
    setTest(null);
    setTestError(null);
    try {
      setTest(await request.post<TestResult>("/api/settings/storages/test", { ...payload(form), id }));
    } catch (e) {
      setTestError(e instanceof Error ? e.message : "Couldn't list files");
    } finally {
      setTesting(false);
    }
  }

  async function save() {
    setSaving(true);
    setFormError(null);
    try {
      const saved = id
        ? await request.patch<StorageSummary>(`/api/settings/storages/${id}`, payload(form))
        : await request.post<StorageSummary>("/api/settings/storages", payload(form));
      await useStorages.invalidate(qc);
      toast(`Saved "${saved.label || saved.name}"`);
      await redirect("/settings/storage");
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't save the storage");
      setSaving(false);
    }
  }

  async function remove() {
    if (!id || !existing) return;
    if (!(await confirmDelete(`Delete "${existing.label || existing.name}"?`))) return;
    try {
      await request.del(`/api/settings/storages/${id}`);
      await useStorages.invalidate(qc);
      router.push("/settings/storage");
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't delete the storage");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <FieldGroup>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor="storage-label">Label</FieldLabel>
              <Input
                id="storage-label"
                value={form.label}
                onChange={(e) => update({ label: e.target.value, ...(nameEdited ? {} : { name: slugify(e.target.value) }) })}
                placeholder="Company files"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="storage-name">Name (identifier)</FieldLabel>
              <Input
                id="storage-name"
                value={form.name}
                onChange={(e) => {
                  setNameEdited(e.target.value !== "");
                  update({ name: e.target.value });
                }}
                placeholder="company_files"
                {...NO_AUTOFILL}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-[16rem_1fr] gap-3">
            <Field>
              <FieldLabel>Provider</FieldLabel>
              <DataSelect
                items={STORAGE_PROVIDERS}
                value={form.provider}
                onChange={(p) => p && update({ provider: p })}
                getValue={(p) => p}
                getLabel={(p) => STORAGE_PROVIDER_LABELS[p]}
                className="w-full"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="storage-location">Location</FieldLabel>
              <Input
                id="storage-location"
                value={form.location}
                onChange={(e) => update({ location: e.target.value })}
                placeholder={LOCATION_PLACEHOLDERS[form.provider]}
              />
            </Field>
          </div>

          {(form.provider === "s3" || form.provider === "gcs") && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field>
                <FieldLabel htmlFor="storage-key-id">{form.provider === "gcs" ? "HMAC access key" : "Access key"}</FieldLabel>
                <Input id="storage-key-id" value={form.keyId} onChange={(e) => update({ keyId: e.target.value })} {...NO_AUTOFILL} />
              </Field>
              <Field>
                <FieldLabel htmlFor="storage-secret">{form.provider === "gcs" ? "HMAC secret" : "Secret key"}</FieldLabel>
                <Input
                  id="storage-secret"
                  type="password"
                  value={form.secret}
                  onChange={(e) => update({ secret: e.target.value })}
                  placeholder={secretPlaceholder}
                  {...NO_PASSWORD_AUTOFILL}
                />
              </Field>
            </div>
          )}

          {form.provider === "s3" && (
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_10rem] gap-3">
              <Field>
                <FieldLabel htmlFor="storage-region">Region</FieldLabel>
                <Input
                  id="storage-region"
                  value={form.region}
                  onChange={(e) => update({ region: e.target.value })}
                  placeholder="us-east-1"
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="storage-endpoint">Endpoint (optional)</FieldLabel>
                <Input
                  id="storage-endpoint"
                  value={form.endpoint}
                  onChange={(e) => update({ endpoint: e.target.value })}
                  placeholder="https://s3.amazonaws.com"
                />
              </Field>
              <Field>
                <FieldLabel>URL style</FieldLabel>
                <DataSelect
                  items={URL_STYLES}
                  value={form.urlStyle}
                  onChange={(s) => update({ urlStyle: s })}
                  getValue={(s) => s}
                  getLabel={(s) => s}
                  clearable
                  clearLabel="Default"
                  placeholder="Default"
                  className="w-full"
                />
              </Field>
            </div>
          )}

          {form.provider === "azure" && (
            <Field>
              <FieldLabel htmlFor="storage-connection-string">Connection string</FieldLabel>
              <Textarea
                id="storage-connection-string"
                value={form.connectionString}
                onChange={(e) => update({ connectionString: e.target.value })}
                placeholder={secretPlaceholder || "DefaultEndpointsProtocol=https;AccountName=…;AccountKey=…"}
                rows={3}
              />
            </Field>
          )}

          {form.provider === "local" &&
            (localBlocked ? (
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertTitle>Local folders are turned off</AlertTitle>
                <AlertDescription>
                  Set <code>LIZARD_DATA_ROOT</code> on the server to the folder Lizard may read from (for example{" "}
                  <code>file:///data/files</code>), then restart Lizard.
                </AlertDescription>
              </Alert>
            ) : (
              dataRoot?.root && (
                <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                  The folder must be inside <code>{dataRoot.root}</code>; a relative path like <code>./files</code> is resolved from there.
                  Leave it empty to use the whole folder.
                </p>
              )
            ))}
        </FieldGroup>
      </Card>

      {(test || testError) && (
        <Card className="p-4 gap-2">
          {testError ? (
            <p className="text-[12.5px]" style={{ color: "var(--destructive)" }}>
              {testError}
            </p>
          ) : test && test.files.length === 0 ? (
            <p className="text-[12.5px]">Connected, but there are no files under this location.</p>
          ) : (
            <>
              <p className="text-[12.5px]">Connected. First files under this location:</p>
              <ul className="text-[12px] font-mono max-h-56 overflow-auto">
                {test?.files.map((file) => (
                  <li key={file} className="truncate">
                    {file}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      {formError && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <div className="flex items-center gap-2">
        <Button onClick={save} disabled={!canSubmit || saving}>
          {saving ? "Saving…" : "Save storage"}
        </Button>
        <Button variant="secondary" onClick={runTest} disabled={!hasLocation || localBlocked || testing}>
          {testing ? <Loader2 className="size-3.5 animate-spin" /> : <FolderSearch className="size-3.5" />} Test: list files
        </Button>
        <Button variant="ghost" onClick={() => redirect("/settings/storage")}>
          Cancel
        </Button>
        {id && (
          <Button variant="destructive" className="ml-auto" onClick={remove}>
            Delete
          </Button>
        )}
      </div>
    </div>
  );
}
