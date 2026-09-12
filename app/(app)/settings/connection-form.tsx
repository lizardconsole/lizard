"use client";

import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { UriTabFields } from "./connection-form-uri-tab";
import { ManualTabFields } from "./connection-form-manual-tab";
import type { ConnectionFormController } from "./connection-form-state";

export type { ConnectionRow, FormState } from "./connection-form-state";

export interface ConnectionFormFieldsProps {
  controller: ConnectionFormController;
}

function StatusPill({ label, result }: { label: string; result: string | null }) {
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
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-xs h-8 px-3 font-medium transition-colors"
            onClick={() => c.setActiveTab(c.activeTab === "uri" ? "manual" : "uri")}
          >
            {c.activeTab === "uri" ? "Fill Manual Fields" : "Paste Connection URI"}
          </Button>
        </div>
      )}

      {c.activeTab === "uri" ? (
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
          setEngine={c.setEngine}
          useSeparateReadWrite={c.useSeparateReadWrite}
          setUseSeparateReadWrite={c.setUseSeparateReadWrite}
          passwordPlaceholder={c.passwordPlaceholder}
          knownTags={c.knownTags}
          connectionId={c.initial?.id}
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
  return (
    <div className="flex items-center gap-2 mt-4">
      <AsyncButton
        variant="secondary"
        disabled={!c.form.host}
        onCancel={c.test.abort}
        cancelLabel="Cancel test"
        onClick={c.runTest}
      >
        Test connection
      </AsyncButton>
      <span className="flex-1" />
      {cancel}
      <Button
        disabled={c.save.isPending}
        onClick={() => {
          c.test.abort();
          c.save.mutate();
        }}
      >
        {c.save.isPending
          ? "Saving…"
          : c.test.pending
            ? "Continue"
            : c.mode === "create"
              ? "Save connection"
              : "Save changes"}
      </Button>
    </div>
  );
}
