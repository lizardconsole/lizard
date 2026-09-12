"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAction } from "@/hooks/use-action";
import { isAbortError } from "@/lib/errors";
import { parseConnectionUri } from "@/lib/parse-uri";
import { DEFAULT_PORTS, type DbEngine } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { useTags } from "@/components/use-tags";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useConnections } from "./use-connections";
import { request } from "@/lib/request";
import { UriTabFields } from "./connection-form-uri-tab";
import { ManualTabFields } from "./connection-form-manual-tab";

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

export interface FormState {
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

export const URI_PLACEHOLDER: Record<DbEngine, string> = {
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
  const [uriAccess, setUriAccess] = useState<"readwrite" | "readonly">("readwrite");
  const [useSeparateReadWrite, setUseSeparateReadWrite] = useState<boolean>(
    initial ? initial.writeUser !== null && initial.writeUser !== initial.readUser : false,
  );
  const isDuplicate = mode === "create" && !!initial;
  const passwordPlaceholder =
    mode === "edit" ? "•••• unchanged" : isDuplicate ? "•••• cloned (credentials loaded)" : "";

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
          <UriTabFields
            id={id}
            form={form}
            setForm={setForm}
            onLabelChange={onLabelChange}
            onNameChange={onNameChange}
            uri={uri}
            uriMsg={uriMsg}
            applyUri={applyUri}
            uriAccess={uriAccess}
            setUriAccess={setUriAccess}
          />
        ) : (
          <ManualTabFields
            id={id}
            form={form}
            setForm={setForm}
            set={set}
            onLabelChange={onLabelChange}
            onNameChange={onNameChange}
            onDatabaseChange={onDatabaseChange}
            setEngine={setEngine}
            useSeparateReadWrite={useSeparateReadWrite}
            setUseSeparateReadWrite={setUseSeparateReadWrite}
            passwordPlaceholder={passwordPlaceholder}
            knownTags={knownTags}
            connectionId={initial?.id}
          />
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
