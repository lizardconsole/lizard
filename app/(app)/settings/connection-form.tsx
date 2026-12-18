"use client";

import { CircleCheck, FileSpreadsheet, Link2, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { config } from "@/config/client";
import { UriTabFields } from "./connection-form-uri-tab";
import { ManualTabFields } from "./connection-form-manual-tab";
import { FileTabFields } from "./connection-form-file-tab";
import type { ConnectionFormController, ConnectionFormTab } from "./connection-form-state";

export type { ConnectionRow, FormState } from "./connection-form-state";

export interface ConnectionFormFieldsProps {
  controller: ConnectionFormController;
}

interface StatusPillProps {
  label: string;
  result: string | null;
}

function StatusPill({ label, result }: StatusPillProps) {
  const ok = result === null;
  return (
    <Alert
      variant={ok ? "success" : "destructive"}
      className={
        ok
          ? "inline-flex h-8 w-auto max-w-xl items-center gap-1.5 rounded-full px-2.5 py-0 *:[svg]:translate-y-0"
          : "w-auto max-w-xl py-1.5"
      }
    >
      {ok ? <CircleCheck /> : <TriangleAlert />}
      <AlertTitle>
        {label} {ok ? "ok" : "failed"}
      </AlertTitle>
      {!ok && <AlertDescription>{result}</AlertDescription>}
    </Alert>
  );
}

export function ConnectionFormFields({ controller }: ConnectionFormFieldsProps) {
  const c = controller;
  return (
    <>
      {c.mode === "create" && (
        <Tabs value={c.activeTab} onValueChange={(value) => c.setActiveTab(value as ConnectionFormTab)}>
          <TabsList size="sm" variant="line">
            <TabsTrigger value="uri">
              <Link2 /> URI
            </TabsTrigger>
            <TabsTrigger value="manual">
              <SlidersHorizontal /> Manual
            </TabsTrigger>
            {config.features.storage && (
              <TabsTrigger value="file">
                <FileSpreadsheet /> File
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      )}

      {c.activeTab === "file" ? (
        <FileTabFields
          id={c.id}
          form={c.form}
          onLabelChange={c.onLabelChange}
          onNameChange={c.onNameChange}
          onHeaderRowChange={c.onHeaderRowChange}
          fileUpload={c.fileUpload}
          currentFile={c.currentFile}
        />
      ) : c.activeTab === "uri" ? (
        <UriTabFields
          id={c.id}
          form={c.form}
          setForm={c.setForm}
          onLabelChange={c.onLabelChange}
          onNameChange={c.onNameChange}
          uri={c.uri}
          uriMsg={c.uriMsg}
          applyUri={c.applyUri}
          uriAccess={c.uriAccess}
          setUriAccess={c.setUriAccess}
        />
      ) : (
        <ManualTabFields
          id={c.id}
          form={c.form}
          setForm={c.setForm}
          set={c.set}
          onLabelChange={c.onLabelChange}
          onNameChange={c.onNameChange}
          onDatabaseChange={c.onDatabaseChange}
          selectKind={c.selectKind}
          useSeparateReadWrite={c.useSeparateReadWrite}
          setUseSeparateReadWrite={c.setUseSeparateReadWrite}
          passwordPlaceholder={c.passwordPlaceholder}
          knownTags={c.knownTags}
          connectionId={c.initial?.id}
          setStorageTarget={c.setStorageTarget}
        />
      )}

      {c.testResult && (
        <div className="flex flex-wrap items-start gap-2">
          <StatusPill label="read" result={c.testResult.read} />
          {c.willTestWrite && <StatusPill label="write" result={c.testResult.write} />}
        </div>
      )}
      {c.error && (
        <p className="text-[13px] text-destructive">
          {c.error}
        </p>
      )}
    </>
  );
}

export interface ConnectionFormActionsProps {
  controller: ConnectionFormController;
  cancel: React.ReactNode;
}

export function ConnectionFormActions({ controller: c, cancel }: ConnectionFormActionsProps) {
  const isFile = c.activeTab === "file";
  return (
    <div className="flex items-center gap-2">
      <AsyncButton
        variant="secondary"
        disabled={isFile || !c.form.host}
        onCancel={c.test.abort}
        cancelLabel="Cancel test"
        onClick={c.runTest}
      >
        Test connection
      </AsyncButton>
      <span className="flex-1" />
      {cancel}
      <AsyncButton
        disabled={isFile && ((!c.fileUpload.uploaded && !c.currentFile) || !!c.fileUpload.uploading)}
        onCancel={c.cancelSave}
        cancelLabel="Cancel save"
        onClick={() => {
          c.test.abort();
          return c.save.mutateAsync().catch(() => {});
        }}
      >
        {c.test.pending ? "Continue" : c.mode === "create" ? "Save connection" : "Save changes"}
      </AsyncButton>
    </div>
  );
}
