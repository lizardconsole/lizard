"use client";

import Link from "next/link";
import { type ChangeEvent, type Dispatch, type SetStateAction } from "react";
import { Plus } from "lucide-react";
import { CONNECTION_KINDS, connectionKind, connectionKindInfo, type ConnectionKind } from "@/lib/connection-kinds";
import { isStorageFormatId } from "@/lib/storage-formats";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DataSelect } from "@/components/ui/data-select";
import { Checkbox } from "@/components/ui/checkbox";
import { EngineIcon } from "@/components/engine-icon";
import { TagsInput } from "@/components/ui/tags-input";
import { useCurrentLocation, withSearchParam } from "@/hooks/redirect";
import { DatabaseSelect } from "./database-select";
import type { FormState, StorageTarget } from "./connection-form-state";
import { StorageFields } from "./connection-form-storage-fields";
import { NO_AUTOFILL, NO_PASSWORD_AUTOFILL } from "./no-autofill";

export interface ManualTabFieldsProps {
  id: string;
  form: FormState;
  setForm: Dispatch<SetStateAction<FormState>>;
  set(k: keyof FormState): (e: ChangeEvent<HTMLInputElement>) => void;
  onLabelChange(e: ChangeEvent<HTMLInputElement>): void;
  onNameChange(e: ChangeEvent<HTMLInputElement>): void;
  onDatabaseChange(database: string): void;
  selectKind(kind: ConnectionKind): void;
  useSeparateReadWrite: boolean;
  setUseSeparateReadWrite: Dispatch<SetStateAction<boolean>>;
  passwordPlaceholder: string;
  knownTags: string[];
  connectionId: string | undefined;
  setStorageTarget(target: StorageTarget): void;
}

export function ManualTabFields({
  id,
  form,
  setForm,
  set,
  onLabelChange,
  onNameChange,
  onDatabaseChange,
  selectKind,
  useSeparateReadWrite,
  setUseSeparateReadWrite,
  passwordPlaceholder,
  knownTags,
  connectionId,
  setStorageTarget,
}: ManualTabFieldsProps) {
  const kind = connectionKind(form.engine, form.host);
  const storageFormat = isStorageFormatId(kind) ? kind : null;
  const location = useCurrentLocation();
  const createStorageHref = withSearchParam("/settings/storage/create", "redirect", location);

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 sm:grid-cols-[11fr_9fr] gap-3">
          <div>
            <label className="label" htmlFor={`${id}-label`}>
              Label (display name, defaults to the database)
            </label>
            <Input id={`${id}-label`} value={form.label} onChange={onLabelChange} placeholder="Users Service" className="w-full" />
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
              {...NO_AUTOFILL}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-3">
            <span className="label">Engine</span>
            <DataSelect
              items={CONNECTION_KINDS}
              value={connectionKindInfo(kind)}
              onChange={(info) => info && selectKind(info.kind)}
              getValue={(info) => info.kind}
              getLabel={(info) => (
                <>
                  <EngineIcon engine={info.engine} className="size-4" />
                  {info.label}
                </>
              )}
              className="w-full"
            />
            {storageFormat && (
              <Link
                href={createStorageHref}
                className="mt-2 text-[12px] inline-flex items-center gap-1 text-muted-foreground hover:underline"
              >
                <Plus className="size-3" /> Add storage
              </Link>
            )}
          </div>
          {storageFormat ? (
            <div className="sm:col-span-9">
              <StorageFields id={id} form={form} format={storageFormat} setStorageTarget={setStorageTarget} />
            </div>
          ) : (
            <>
              <div className="sm:col-span-6">
                <label className="label" htmlFor={`${id}-host`}>
                  Host
                </label>
                <Input
                  id={`${id}-host`}
                  value={form.host}
                  onChange={set("host")}
                  placeholder={form.engine === "mongo" ? "host or host1,host2" : "localhost"}
                  {...NO_AUTOFILL}
                />
              </div>
              <div className="sm:col-span-3">
                <label className="label" htmlFor={`${id}-port`}>
                  Port
                </label>
                <Input id={`${id}-port`} value={form.port} onChange={set("port")} />
              </div>
            </>
          )}
        </div>

        {form.engine === "mongo" && (
          <p className="text-[12px] -mt-1 text-muted-foreground">
            For a replica set, use comma-separated hosts, e.g. <code>host1:27017,host2:27017</code>.
          </p>
        )}
      </div>

      <div className="border-t border-border pt-3 mt-2">
        {!storageFormat && (
          <>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Database Credentials</h3>
            {!useSeparateReadWrite ? (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor={`${id}-read-user`}>
                    Username (optional)
                  </label>
                  <Input id={`${id}-read-user`} value={form.readUser} onChange={set("readUser")} placeholder="db_user" {...NO_AUTOFILL} />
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
                    {...NO_PASSWORD_AUTOFILL}
                  />
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor={`${id}-read-user`}>
                    Read user (SELECT role)
                  </label>
                  <Input
                    id={`${id}-read-user`}
                    value={form.readUser}
                    onChange={set("readUser")}
                    placeholder="lizard_read"
                    {...NO_AUTOFILL}
                  />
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
                    {...NO_PASSWORD_AUTOFILL}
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
                    {...NO_AUTOFILL}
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
                    {...NO_PASSWORD_AUTOFILL}
                  />
                </div>
              </div>
            )}

            <div className="mt-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
                  <Checkbox checked={form.readOnly} onCheckedChange={(checked) => setForm((f) => ({ ...f, readOnly: checked === true }))} />
                  Mark as Read-only connection (blocks write operations in Lizard)
                </label>

                <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
                  <Checkbox checked={form.ssl} onCheckedChange={(checked) => setForm((f) => ({ ...f, ssl: checked === true }))} />
                  Use SSL connection
                </label>
              </div>

              <label className="flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
                <Checkbox checked={useSeparateReadWrite} onCheckedChange={(checked) => setUseSeparateReadWrite(checked === true)} />
                Use separate write credentials
              </label>

              {form.engine === "mongo" && (
                <p className="text-[12px] text-muted-foreground">
                  MongoDB has no read-only query mode, so the read user's role is the only thing stopping a query from writing. Use a user
                  with the built-in <code>read</code> role for reads, and separate write credentials (<code>readWrite</code>) only if you
                  want to edit documents in Lizard.
                </p>
              )}
            </div>

            <div className="border-t border-border pt-3 mt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">Target Database</h3>
              <DatabaseSelect
                value={form.database}
                onChange={onDatabaseChange}
                connectionId={connectionId}
                engine={form.engine}
                host={form.host}
                port={form.port}
                readUser={form.readUser}
                readPassword={form.readPassword}
                ssl={form.ssl}
                options={form.options}
              />
            </div>
          </>
        )}

        <div className={storageFormat ? "flex flex-col gap-3" : "border-t border-border pt-3 mt-4 flex flex-col gap-3"}>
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
    </>
  );
}
