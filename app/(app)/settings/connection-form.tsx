"use client";

import { FileSpreadsheet, Link2, SlidersHorizontal } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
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
  return result === null ? (
    <span className="tag" style={{ color: "var(--success)" }}>
      {label} ok
    </span>
  ) : (
    <span className="tag" style={{ color: "var(--destructive)" }} title={result}>
      {label} failed
    </span>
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
          savedHiveLayout={c.savedHiveLayout}
        />
      )}

      {c.testResult && (
        <div className="flex items-center gap-2">
          <StatusPill label="read" result={c.testResult.read} />
          {c.willTestWrite && <StatusPill label="write" result={c.testResult.write} />}
          {c.testResult.read && (
            <span className="text-[12px]" style={{ color: "var(--destructive)" }}>
              {c.testResult.read}
            </span>
          )}
        </div>
      )}
      {c.error && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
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
    <div className="flex items-center gap-2 mt-4">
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
