"use client";

import { useId, useState } from "react";
import { Check } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAction } from "@/hooks/use-action";
import { isAbortError } from "@/lib/errors";
import { parseConnectionUri } from "@/lib/parse-uri";
import { DB_ENGINES, DEFAULT_PORTS, type DbEngine } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { Switch } from "@/components/ui/switch";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { DatabaseSelect } from "./database-select";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useConnections } from "./use-connections";
import { request } from "@/lib/request";

export interface ConnectionRow {
  id: string;
  name: string;
  label: string;
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  readUser: string;
  writeUser: string | null;
  hasWrite: boolean;
  ssl: boolean;
  options?: string | null;
  disabled: boolean;
  readOnly: boolean;
  tags: string[];
  description: string | null;
}

interface FormState {
  engine: DbEngine;
  name: string;
  label: string;
  host: string;
  port: string;
  database: string;
  readUser: string;
  readPassword: string;
  writeUser: string;
  writePassword: string;
  ssl: boolean;
  readOnly: boolean;
  options: string;
  tags: string[];
  description: string;
}

const BLANK: FormState = {
  engine: "postgres",
  name: "",
  label: "",
  host: "localhost",
  port: String(DEFAULT_PORTS.postgres),
  database: "",
  readUser: "",
  readPassword: "",
  writeUser: "",
  writePassword: "",
  ssl: false,
  readOnly: false,
  options: "",
  tags: [],
  description: "",
};

// URI placeholder per engine, so the field shows a relevant example.
const URI_PLACEHOLDER: Record<DbEngine, string> = {
  postgres: "postgres://user:password@host:5432/database?sslmode=require",
  mysql: "mysql://user:password@host:3306/database",
  mongo: "mongodb://user:password@host:27017/database",
};

function slugify(s: string): string {
  const slug = s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug.slice(0, 40) || "connection";
}

export function ConnectionForm({
  mode,
  initial,
  onClose,
}: {
  mode: "create" | "edit" | null;
  initial?: ConnectionRow;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const knownTags = useTags();
  const id = useId();
  const [form, setForm] = useState<FormState>(
    initial
      ? {
          engine: initial.engine,
          name: initial.name,
          label: initial.label,
          host: initial.host,
          port: String(initial.port),
          database: initial.database,
          readUser: initial.readUser,
          readPassword: "",
          writeUser: initial.writeUser ?? "",
          writePassword: "",
          ssl: initial.ssl,
          readOnly: initial.readOnly ?? false,
          options: initial.options ?? "",
          tags: initial.tags ?? [],
          description: initial.description ?? "",
        }
      : BLANK,
  );
  const [labelTouched, setLabelTouched] = useState(mode === "edit");
  const [nameTouched, setNameTouched] = useState(mode === "edit");
  const [uri, setUri] = useState("");
  const [uriMsg, setUriMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    read: string | null;
    write: string | null;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<"uri" | "manual">(mode === "create" && !initial ? "uri" : "manual");
  // The URI tab has no read/write user split like Manual Fields does — a
  // pasted URI is one set of credentials, so this decides whether that set
  // also becomes the write role or the connection is saved read-only.
  const [uriAccess, setUriAccess] = useState<"readwrite" | "readonly">("readwrite");
  const [useSeparateReadWrite, setUseSeparateReadWrite] = useState<boolean>(
    initial ? initial.writeUser !== null && initial.writeUser !== initial.readUser : false,
  );
  const isDuplicate = mode === "create" && !!initial;
  const passwordPlaceholder =
    mode === "edit" ? "•••• unchanged" : isDuplicate ? "•••• cloned (credentials loaded)" : "";

  // Write credentials to actually send: on the URI tab it's the readwrite/
  // readonly switch (a pasted URI is a single set of creds); on Manual
  // Fields it's the existing separate-user checkbox.
  const isUriTab = activeTab === "uri";
  const wUser = isUriTab
    ? uriAccess === "readonly"
      ? null
      : form.writeUser
    : useSeparateReadWrite
      ? form.writeUser || null
      : form.readUser;
  const wPass = isUriTab
    ? uriAccess === "readonly"
      ? null
      : form.writePassword
    : useSeparateReadWrite
      ? form.writePassword || null
      : form.readPassword;
  const willTestWrite = isUriTab ? uriAccess === "readwrite" : !form.readOnly;

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({
      ...f,
      [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value,
    }));

  function onNameChange(e: React.ChangeEvent<HTMLInputElement>) {
    setNameTouched(true);
    const name = e.target.value;
    setForm((f) => ({ ...f, name }));
  }

  function onLabelChange(e: React.ChangeEvent<HTMLInputElement>) {
    setLabelTouched(true);
    const label = e.target.value;
    setForm((f) => ({ ...f, label, name: nameTouched ? f.name : slugify(label) }));
  }

  function onDatabaseChange(database: string) {
    setForm((f) => {
      const label = labelTouched ? f.label : database;
      const name = nameTouched ? f.name : slugify(label);
      return { ...f, database, label, name };
    });
  }

  // Switching engine swaps the port to the new engine's default when the
  // current port is still a (any engine's) default — so a hand-typed port is
  // never clobbered, but the common case just works.
  const setEngine = (engine: DbEngine) => {
    setTestResult(null);
    setForm((f) => {
      const portIsDefault = Object.values(DEFAULT_PORTS).some((p) => String(p) === f.port) || f.port === "";
      return { ...f, engine, port: portIsDefault ? String(DEFAULT_PORTS[engine]) : f.port };
    });
  };

  const applyUri = (raw: string) => {
    setUri(raw);
    setTestResult(null);
    if (!raw.trim()) {
      setUriMsg(null);
      return;
    }
    const p = parseConnectionUri(raw);
    if (!p) {
      setUriMsg("Not a valid postgres://, mysql:// or mongodb:// URI");
      return;
    }
    setUriMsg(`Parsed ${ENGINE_LABELS[p.engine]} — credentials filled`);
    setForm((f) => ({
      ...f,
      engine: p.engine,
      name: nameTouched ? f.name : p.name,
      label: labelTouched ? f.label : p.database,
      host: p.host,
      port: String(p.port),
      database: p.database,
      readUser: p.user,
      readPassword: p.password,
      writeUser: p.user,
      writePassword: p.password,
      ssl: p.ssl,
      options: p.options ?? "",
    }));
  };

  // The test dials the customer's database, so it can sit on a driver timeout
  // for a long time against an unreachable host — the one call in this form
  // the user needs a way out of.
  const test = useAction((_: void, signal) =>
    request.post<{ read: string | null; write: string | null }>(
      "/api/connections/test",
      {
        connectionId: initial ? initial.id : undefined,
        engine: form.engine,
        host: form.host,
        port: Number(form.port),
        database: form.database,
        readUser: form.readUser,
        readPassword: form.readPassword,
        writeUser: wUser,
        writePassword: wPass,
        ssl: form.ssl,
        readOnly: isUriTab ? uriAccess === "readonly" : form.readOnly,
        options: form.options || null,
      },
      { signal },
    ),
  );

  // Handled here rather than left to reject, so the failure lands in the form's
  // own error line instead of a toast — and settling either way means the
  // button sees a resolved promise and stays quiet. A cancel the user asked
  // for isn't a failure worth reporting at all.
  const runTest = () =>
    test().then(
      (r) => {
        setTestResult(r);
        setError(null);
      },
      (e) => {
        if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
      },
    );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const base = {
        engine: form.engine,
        name: form.name,
        label: form.label || null,
        host: form.host,
        port: Number(form.port),
        database: form.database,
        readUser: form.readUser,
        ssl: form.ssl,
        readOnly: isUriTab ? uriAccess === "readonly" : form.readOnly,
        options: form.options || null,
        tags: form.tags,
        description: form.description || null,
      };
      if (mode === "create") {
        await request.post("/api/settings/connections", {
          ...base,
          cloneFrom: initial ? initial.id : undefined,
          readPassword: form.readPassword,
          writeUser: wUser,
          writePassword: wPass,
        });
        return;
      }
      // edit: only send passwords the user actually typed (blank = unchanged)
      const patch: Record<string, unknown> = {
        ...base,
        writeUser: wUser,
      };
      if (form.readPassword) patch.readPassword = form.readPassword;
      if (useSeparateReadWrite) {
        if (form.writePassword) patch.writePassword = form.writePassword;
      } else {
        if (form.readPassword) patch.writePassword = form.readPassword;
      }
      await request.patch(`/api/settings/connections/${initial!.id}`, patch);
    },
    onSuccess: () => {
      useConnections.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
      onClose();
    },
    onError: (e: Error) => setError(e.message),
  });

  const statusPill = (label: string, result: string | null) =>
    result === null ? (
      <span className="tag" style={{ color: "var(--success)" }}>
        {label} ok
      </span>
    ) : (
      <span className="tag" style={{ color: "var(--destructive)" }} title={result}>
        {label} failed
      </span>
    );

  return (
    <Dialog open={Boolean(mode)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton
        className="w-3xl max-w-[94vw] sm:max-w-3xl max-h-[90vh] overflow-y-auto scrollbar-thin"
      >
        <DialogHeader className="flex flex-row items-center justify-between pr-8">
          <DialogTitle className="flex items-center gap-2">
            <EngineIcon engine={form.engine} className="size-5" />
            {mode === "create" ? "Add connection" : `Edit “${initial?.label}”`}
          </DialogTitle>
          {mode === "create" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-xs h-8 px-3 font-medium transition-colors"
              onClick={() => setActiveTab(activeTab === "uri" ? "manual" : "uri")}
            >
              {activeTab === "uri" ? "Fill Manual Fields" : "Paste Connection URI"}
            </Button>
          )}
        </DialogHeader>

        {activeTab === "uri" ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-[55%_45%] gap-3">
              <div>
                <label className="label" htmlFor={`${id}-uri-label`}>
                  Label (display name, defaults to the identifier)
                </label>
                <Input
                  id={`${id}-uri-label`}
                  value={form.label}
                  onChange={onLabelChange}
                  placeholder="Users Service"
                  className="w-full"
                />
              </div>
              <div>
                <label className="label" htmlFor={`${id}-uri-name`}>
                  Name (identifier, e.g. users_service)
                </label>
                <Input
                  id={`${id}-uri-name`}
                  value={form.name}
                  onChange={onNameChange}
                  placeholder="users_service"
                  className="w-full"
                />
              </div>
            </div>
            <div>
              <label className="label" htmlFor={`${id}-uri`}>
                Connection URI
              </label>
              <Input
                id={`${id}-uri`}
                className="code"
                placeholder={URI_PLACEHOLDER[form.engine]}
                value={uri}
                onChange={(e) => applyUri(e.target.value)}
              />
              {uriMsg && (
                <p
                  className="text-[12px] mt-1 flex items-center gap-1"
                  style={{
                    color: uriMsg.startsWith("Parsed") ? "var(--success)" : "var(--warning)",
                  }}
                >
                  {uriMsg.startsWith("Parsed") && <Check className="size-3.5" />}
                  {uriMsg}
                </p>
              )}
            </div>
            <div>
              <label className="label">Access</label>
              <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer">
                <Switch
                  checked={uriAccess === "readwrite"}
                  onCheckedChange={(checked) => setUriAccess(checked ? "readwrite" : "readonly")}
                />
                {uriAccess === "readwrite" ? "Read-write" : "Read-only"}
              </label>
              <p className="text-[12px] mt-1" style={{ color: "var(--muted-foreground)" }}>
                {uriAccess === "readonly"
                  ? "Saved without write credentials — this connection can only be browsed, not edited."
                  : "The URI's credentials are used for both reading and writing."}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-[55%_45%] gap-3">
              <div>
                <label className="label" htmlFor={`${id}-label`}>
                  Label (display name, defaults to the database)
                </label>
                <Input
                  id={`${id}-label`}
                  value={form.label}
                  onChange={onLabelChange}
                  placeholder="Users Service"
                  className="w-full"
                />
              </div>
              <div>
                <label className="label" htmlFor={`${id}-name`}>
                  Connection Name (identifier, e.g. users_service)
                </label>
                <Input
                  id={`${id}-name`}
                  value={form.name}
                  onChange={onNameChange}
                  placeholder="users_service"
                  className="w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3">
                <span className="label">Engine</span>
                <DataSelect
                  items={DB_ENGINES}
                  value={form.engine}
                  onChange={(e) => e && setEngine(e)}
                  getValue={(e) => e}
                  getLabel={(e) => (
                    <>
                      <EngineIcon engine={e} className="size-4" />
                      {ENGINE_LABELS[e]}
                    </>
                  )}
                  className="w-full"
                />
              </div>
              <div className="sm:col-span-6">
                <label className="label" htmlFor={`${id}-host`}>
                  Host
                </label>
                <Input
                  id={`${id}-host`}
                  value={form.host}
                  onChange={set("host")}
                  placeholder={form.engine === "mongo" ? "host or host1,host2" : "localhost"}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="label" htmlFor={`${id}-port`}>
                  Port
                </label>
                <Input id={`${id}-port`} value={form.port} onChange={set("port")} />
              </div>
            </div>

            {form.engine === "mongo" && (
              <p className="text-[12px] -mt-1 text-muted-foreground">
                For a replica set, use comma-separated hosts, e.g. <code>host1:27017,host2:27017</code>.
              </p>
            )}
          </div>
        )}

        {activeTab === "manual" && (
          <div className="border-t border-border pt-3 mt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
              Database Credentials
            </h3>
            {!useSeparateReadWrite ? (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor={`${id}-read-user`}>
                    Username (optional)
                  </label>
                  <Input id={`${id}-read-user`} value={form.readUser} onChange={set("readUser")} placeholder="db_user" />
                </div>
                <div>
                  <label className="label" htmlFor={`${id}-read-password`}>
                    Password (optional)
                  </label>
                  <Input
                    id={`${id}-read-password`}
                    type="password"
                    value={form.readPassword}
                    onChange={set("readPassword")}
                    placeholder={passwordPlaceholder}
                  />
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor={`${id}-read-user`}>
                    Read user (SELECT role)
                  </label>
                  <Input id={`${id}-read-user`} value={form.readUser} onChange={set("readUser")} placeholder="lizard_read" />
                </div>
                <div>
                  <label className="label" htmlFor={`${id}-read-password`}>
                    Read password
                  </label>
                  <Input
                    id={`${id}-read-password`}
                    type="password"
                    value={form.readPassword}
                    onChange={set("readPassword")}
                    placeholder={passwordPlaceholder}
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`${id}-write-user`}>
                    Write user (CRUD role)
                  </label>
                  <Input
                    id={`${id}-write-user`}
                    value={form.writeUser}
                    onChange={set("writeUser")}
                    placeholder="lizard_write"
                  />
                </div>
                <div>
                  <label className="label" htmlFor={`${id}-write-password`}>
                    Write password
                  </label>
                  <Input
                    id={`${id}-write-password`}
                    type="password"
                    value={form.writePassword}
                    onChange={set("writePassword")}
                    placeholder={passwordPlaceholder}
                  />
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-col gap-2">
              <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
                <input
                  type="checkbox"
                  checked={form.readOnly}
                  onChange={(e) => setForm((f) => ({ ...f, readOnly: e.target.checked }))}
                />
                Mark as Read-only connection (blocks write operations in Lizard)
              </label>

              <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
                <input
                  type="checkbox"
                  checked={useSeparateReadWrite}
                  onChange={(e) => setUseSeparateReadWrite(e.target.checked)}
                />
                Use separate write credentials
              </label>
            </div>

            <div className="border-t border-border pt-3 mt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                Target Database
              </h3>
              <DatabaseSelect
                value={form.database}
                onChange={onDatabaseChange}
                connectionId={initial?.id}
                engine={form.engine}
                host={form.host}
                port={form.port}
                readUser={form.readUser}
                readPassword={form.readPassword}
                ssl={form.ssl}
                options={form.options}
              />
            </div>

            <div className="border-t border-border pt-3 mt-4 flex flex-col gap-3">
              <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
                <input type="checkbox" checked={form.ssl} onChange={set("ssl")} /> Use SSL connection
              </label>

              <div>
                <label className="text-[13px] font-medium block mb-1">
                  Tags
                  <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                    group this connection — filter by them on the connections list
                  </span>
                </label>
                <TagsInput
                  value={form.tags}
                  onChange={(tags) => setForm((f) => ({ ...f, tags }))}
                  suggestions={knownTags}
                  placeholder="e.g. billing, prod, pci…"
                />
              </div>

              <div>
                <label className="text-[13px] font-medium block mb-1" htmlFor={`${id}-description`}>
                  Description
                  <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                    what this connection is for — helps AI generate better queries
                  </span>
                </label>
                <Textarea
                  id={`${id}-description`}
                  value={form.description}
                  onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="e.g. order service — holds orders, order_items, refunds"
                  rows={2}
                />
              </div>

              {form.engine === "mongo" && (
                <div>
                  <label className="label" htmlFor={`${id}-options`}>
                    Driver Options
                  </label>
                  <Input
                    id={`${id}-options`}
                    className="code w-full"
                    placeholder="authSource=admin&replicaSet=rs0&readPreference=secondary"
                    value={form.options}
                    onChange={set("options")}
                  />
                  <p className="text-[12px] mt-1 text-muted-foreground">
                    Extra MongoDB query parameters (e.g. <code>authSource</code>, <code>replicaSet</code>).
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {testResult && (
          <div className="flex items-center gap-2">
            {statusPill("read", testResult.read)}
            {willTestWrite && statusPill("write", testResult.write)}
            {testResult.read && (
              <span className="text-[12px]" style={{ color: "var(--destructive)" }}>
                {testResult.read}
              </span>
            )}
          </div>
        )}
        {error && (
          <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}

        <div className="flex items-center gap-2 mt-4">
          {/* mutateAsync (not mutate) so the button sees the promise and owns
              the spinner; the .catch keeps its failure toast quiet, since
              onError already renders the message inline below the form. */}
          <AsyncButton
            variant="secondary"
            disabled={!form.host}
            onCancel={test.abort}
            cancelLabel="Cancel test"
            onClick={runTest}
          >
            Test connection
          </AsyncButton>
          <span className="flex-1" />
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {/* Reads "Continue" mid-test: saving doesn't depend on the result, so
              a test still hanging on an unreachable host shouldn't hold the
              form hostage. Drops the in-flight test on the way out — nobody is
              waiting on it once the connection is saved. */}
          <Button
            disabled={saveMutation.isPending}
            onClick={() => {
              test.abort();
              saveMutation.mutate();
            }}
          >
            {saveMutation.isPending
              ? "Saving…"
              : test.pending
                ? "Continue"
                : mode === "create"
                  ? "Save connection"
                  : "Save changes"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
