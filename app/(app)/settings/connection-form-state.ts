"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { createQuerySchema } from "@/hooks/query-schema";
import { useAction } from "@/hooks/action";
import { useSignal } from "@/hooks/signal";
import { isAbortError } from "@/lib/errors";
import { parseConnectionUri } from "@/lib/parse-uri";
import { DEFAULT_PORTS, type DbEngine } from "@/lib/types";
import { CONNECTION_KIND_IDS, CONNECTION_URI_HINT, connectionKind, connectionKindInfo, type ConnectionKind } from "@/lib/connection-kinds";
import { useTags } from "@/components/use-tags";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { useConnections } from "./use-connections";
import { useConnectionTags } from "./use-connection-tags";
import { useConnectionFileUpload } from "./use-connection-file-upload";
import {
  connectionFileExtension,
  DEFAULT_HEADER_ROW,
  HIVE_LAYOUT_OPTION,
  formatFileOptions,
  parseFileOptions,
} from "@/lib/connection-files";
import { isLakeFormat, isStorageFormatId, storageConnectionFormat, type StorageFormatId } from "@/lib/storage-formats";
import { slugify } from "@/lib/slug";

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
  createdAt: string;
  managed: boolean;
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
  headerRow: number;
  hiveLayout: boolean;
  tags: string[];
  description: string;
}

export interface TestResult {
  read: string | null;
  write: string | null;
}

export type ConnectionFormMode = "create" | "edit";

export interface StorageTarget {
  format: StorageFormatId;
  storage: string;
  path: string;
  headerRow: number;
  hiveLayout: boolean;
}

export interface CurrentConnectionFile {
  key: string;
  filename: string;
  headerRow: number;
}
export type ConnectionFormTab = "uri" | "manual" | "file";

export interface UseConnectionFormOptions {
  mode: ConnectionFormMode;
  initial: ConnectionRow | undefined;
  onSaved(connection: ConnectionRow): void | Promise<void>;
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
  headerRow: DEFAULT_HEADER_ROW,
  hiveLayout: false,
  tags: [],
  description: "",
};

const useConnectionFormParams = createQuerySchema({
  tab: z.enum(["uri", "manual", "file"]).optional(),
  engine: z.enum(CONNECTION_KIND_IDS).optional(),
});

function storageUri({ host, options }: ConnectionRow): string {
  return options ? `${host}?${options}` : host;
}

function storageTargetQuery({ format, headerRow, hiveLayout }: StorageTarget): string {
  if (format === "duckdb" && headerRow !== DEFAULT_HEADER_ROW) return `?header=${headerRow}`;
  if (isLakeFormat(format) && hiveLayout) return `?${HIVE_LAYOUT_OPTION}`;
  return "";
}

function blankForKind(kind: ConnectionKind | undefined): FormState {
  if (!kind || kind === BLANK.engine) return BLANK;
  if (isStorageFormatId(kind)) return { ...BLANK, engine: "duckdb", host: `${kind}://`, port: "0" };
  return { ...BLANK, engine: kind, port: String(DEFAULT_PORTS[kind]) };
}

function connectionSlug(label: string): string {
  return slugify(label).slice(0, 40) || "connection";
}

function toCurrentFile(initial: ConnectionRow): CurrentConnectionFile {
  const { filename, headerRow } = parseFileOptions(initial.options);
  return { key: initial.host, filename: filename ?? initial.database, headerRow };
}

function toFormState(initial: ConnectionRow | undefined): FormState {
  if (!initial) return BLANK;
  return {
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
    headerRow: parseFileOptions(initial.options).headerRow,
    hiveLayout: parseFileOptions(initial.options).hiveLayout,
    tags: initial.tags ?? [],
    description: initial.description ?? "",
  };
}

export function useConnectionForm({ mode, initial, onSaved }: UseConnectionFormOptions) {
  const qc = useQueryClient();
  const knownTags = useTags();
  const id = useId();
  const [{ tab, engine: engineParam }, setParams] = useConnectionFormParams();
  const [form, setForm] = useState<FormState>(() => (initial ? toFormState(initial) : blankForKind(engineParam)));
  const [labelTouched, setLabelTouched] = useState(mode === "edit");
  const [nameTouched, setNameTouched] = useState(mode === "edit");
  const storageInitial = initial?.engine === "duckdb" && storageConnectionFormat(initial.host) !== null;
  const [uri, setUri] = useState(storageInitial ? storageUri(initial!) : "");
  const [uriMsg, setUriMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const currentFile = initial?.engine === "duckdb" && !storageInitial ? toCurrentFile(initial) : null;
  const defaultTab: ConnectionFormTab = mode === "create" && !initial ? "uri" : "manual";
  const fileTabUnavailable = !config.features.storage || mode === "edit";
  const activeTab: ConnectionFormTab = currentFile ? "file" : tab === "file" && fileTabUnavailable ? defaultTab : (tab ?? defaultTab);
  const setActiveTab = (next: ConnectionFormTab) => setParams({ tab: next });
  const [uriAccess, setUriAccess] = useState<"readwrite" | "readonly">("readwrite");
  const [useSeparateReadWrite, setUseSeparateReadWrite] = useState<boolean>(
    initial ? initial.writeUser !== null && initial.writeUser !== initial.readUser : false,
  );

  const isDuplicate = mode === "create" && !!initial;
  const passwordPlaceholder = mode === "edit" ? "•••• unchanged" : isDuplicate ? "•••• cloned (credentials loaded)" : "";

  const isUriTab = activeTab === "uri";
  const fromStorage = form.engine === "duckdb";
  const uriReadOnly = fromStorage || uriAccess === "readonly";
  const writeUser = fromStorage
    ? null
    : isUriTab
      ? uriReadOnly
        ? null
        : form.writeUser
      : useSeparateReadWrite
        ? form.writeUser || null
        : form.readUser;
  const writePassword = fromStorage
    ? null
    : isUriTab
      ? uriReadOnly
        ? null
        : form.writePassword
      : useSeparateReadWrite
        ? form.writePassword || null
        : form.readPassword;
  const readOnly = fromStorage || (isUriTab ? uriReadOnly : form.readOnly);
  const willTestWrite = !readOnly;

  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  function onNameChange(e: React.ChangeEvent<HTMLInputElement>) {
    setNameTouched(true);
    setForm((f) => ({ ...f, name: e.target.value }));
  }

  function onLabelChange(e: React.ChangeEvent<HTMLInputElement>) {
    setLabelTouched(true);
    const label = e.target.value;
    setForm((f) => ({ ...f, label, name: nameTouched ? f.name : connectionSlug(label) }));
  }

  function onHeaderRowChange(headerRow: number) {
    setForm((f) => ({ ...f, headerRow }));
  }

  function onDatabaseChange(database: string) {
    setForm((f) => {
      const label = labelTouched ? f.label : database;
      return { ...f, database, label, name: nameTouched ? f.name : connectionSlug(label) };
    });
  }

  const setEngine = (engine: DbEngine) => {
    setTestResult(null);
    setForm((f) => {
      const portIsDefault = Object.values(DEFAULT_PORTS).some((p) => String(p) === f.port) || f.port === "";
      const leavingStorage = f.engine === "duckdb" && engine !== "duckdb";
      return {
        ...f,
        engine,
        host: leavingStorage ? BLANK.host : f.host,
        database: leavingStorage ? "" : f.database,
        options: leavingStorage ? "" : f.options,
        port: portIsDefault ? String(DEFAULT_PORTS[engine]) : f.port,
      };
    });
  };

  const setStorageTarget = (target: StorageTarget) => {
    const { format, storage, path, headerRow, hiveLayout } = target;
    setTestResult(null);
    const query = storageTargetQuery(target);
    const parsed = storage ? parseConnectionUri(`${format}://${storage}/${path.replace(/^\/+/, "")}${query}`) : null;
    setForm((f) => {
      const host = parsed?.host ?? `${format}://${storage}/${path.replace(/^\/+/, "")}`;
      const database = parsed?.database ?? "";
      const label = labelTouched ? f.label : database;
      return {
        ...f,
        engine: "duckdb",
        host,
        port: "0",
        database,
        readUser: "",
        readPassword: "",
        writeUser: "",
        writePassword: "",
        ssl: false,
        options: parsed?.options ?? "",
        headerRow,
        hiveLayout,
        label,
        name: nameTouched ? f.name : connectionSlug(label),
      };
    });
  };

  const selectKind = (kind: ConnectionKind) => {
    setParams({ engine: kind });
    if (!isStorageFormatId(kind)) return setEngine(kind);
    const current = connectionKind(form.engine, form.host);
    const storage = isStorageFormatId(current) ? (URL.parse(form.host)?.host ?? "") : "";
    setStorageTarget({ format: kind, storage, path: "", headerRow: form.headerRow, hiveLayout: form.hiveLayout });
  };

  const fileUpload = useConnectionFileUpload({
    extension: currentFile && connectionFileExtension(currentFile.key),
    onUploaded(file) {
      const label = file.filename.replace(/\.[^.]+$/, "");
      setForm((f) => ({
        ...f,
        label: labelTouched ? f.label : label,
        name: nameTouched ? f.name : connectionSlug(labelTouched ? f.label : label),
      }));
    },
  });

  const applyUri = (raw: string) => {
    setUri(raw);
    setTestResult(null);
    if (!raw.trim()) {
      setUriMsg(null);
      return;
    }
    const p = parseConnectionUri(raw);
    if (!p) {
      setUriMsg(CONNECTION_URI_HINT);
      return;
    }
    const parsedKind = connectionKind(p.engine, p.host);
    const { label } = connectionKindInfo(parsedKind);
    if (mode === "create") setParams({ engine: parsedKind });
    setUriMsg(
      p.engine === "duckdb"
        ? `Parsed ${label} "${p.database}" on storage "${new URL(p.host).host}"`
        : `Parsed ${label} — credentials filled`,
    );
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
      headerRow: parseFileOptions(p.options).headerRow,
      hiveLayout: parseFileOptions(p.options).hiveLayout,
    }));
  };

  const test = useAction((_: void, signal) =>
    request.post<TestResult>(
      "/api/connections/test",
      {
        connectionId: initial ? initial.id : undefined,
        engine: form.engine,
        host: form.host,
        port: Number(form.port),
        database: form.database,
        readUser: form.readUser,
        readPassword: form.readPassword,
        writeUser,
        writePassword,
        ssl: form.ssl,
        readOnly,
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

  const saveSignal = useSignal();
  const save = useMutation({
    mutationFn: async () => {
      const signal = saveSignal();
      if (activeTab === "file") {
        const replacement = fileUpload.uploaded;
        const fileFields = {
          name: form.name,
          label: form.label || null,
          tags: form.tags,
          description: form.description || null,
        };
        const file = replacement ?? currentFile;
        if (!file) throw new Error("Upload a file first");
        const options = formatFileOptions({ filename: file.filename, headerRow: form.headerRow });
        if (mode === "edit") {
          return request.patch<ConnectionRow>(
            `/api/settings/connections/${initial!.id}`,
            { ...fileFields, host: file.key, options },
            { signal },
          );
        }
        return request.post<ConnectionRow>(
          "/api/settings/connections",
          {
            ...fileFields,
            engine: "duckdb",
            host: file.key,
            database: replacement ? replacement.filename : initial!.database,
            options,
            readOnly: true,
          },
          { signal },
        );
      }
      const base = {
        engine: form.engine,
        name: form.name,
        label: form.label || null,
        host: form.host,
        port: fromStorage ? undefined : Number(form.port),
        database: form.database,
        readUser: form.readUser,
        ssl: form.ssl,
        readOnly,
        options: form.options || null,
        tags: form.tags,
        description: form.description || null,
      };
      if (mode === "create") {
        return request.post<ConnectionRow>(
          "/api/settings/connections",
          {
            ...base,
            cloneFrom: initial ? initial.id : undefined,
            readPassword: form.readPassword,
            writeUser,
            writePassword,
          },
          { signal },
        );
      }
      const patch: Record<string, unknown> = { ...base, writeUser };
      if (form.readPassword) patch.readPassword = form.readPassword;
      if (useSeparateReadWrite) {
        if (form.writePassword) patch.writePassword = form.writePassword;
      } else if (form.readPassword) {
        patch.writePassword = form.readPassword;
      }
      return request.patch<ConnectionRow>(`/api/settings/connections/${initial!.id}`, patch, { signal });
    },
    onSuccess: (connection) => {
      fileUpload.commit();
      useConnections.invalidate(qc);
      useConnectionTags.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
      return onSaved(connection);
    },
    onError: (e: Error) => {
      if (!isAbortError(e)) setError(e.message);
    },
  });

  return {
    id,
    form,
    setForm,
    set,
    mode,
    initial,
    isDuplicate,
    passwordPlaceholder,
    knownTags,
    activeTab,
    setActiveTab,
    uri,
    uriMsg,
    applyUri,
    fileUpload,
    currentFile,
    uriAccess,
    setUriAccess,
    useSeparateReadWrite,
    setUseSeparateReadWrite,
    onNameChange,
    onLabelChange,
    onHeaderRowChange,
    onDatabaseChange,
    setEngine,
    setStorageTarget,
    savedHiveLayout: mode === "edit" && !!initial && parseFileOptions(initial.options).hiveLayout,
    selectKind,
    test,
    runTest,
    testResult,
    willTestWrite,
    error,
    save,
    cancelSave: saveSignal.abort,
  };
}

export type ConnectionFormController = ReturnType<typeof useConnectionForm>;
