"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export interface ConfirmOptions {
  title: React.ReactNode;
  description?: React.ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (value: boolean) => void;
}

type OpenConfirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<OpenConfirm | null>(null);

export function AlertProvider({ children }: { children: React.ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);

  const open = useCallback<OpenConfirm>((options) => {
    return new Promise<boolean>((resolve) => {
      setPending({ ...options, resolve });
    });
  }, []);

  const close = (result: boolean) => {
    pending?.resolve(result);
    setPending(null);
  };

  return (
    <ConfirmContext.Provider value={open}>
      {children}
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(next) => !next && close(false)}
        title={pending?.title ?? ""}
        description={pending?.description ?? ""}
        confirmLabel={pending?.confirmLabel ?? "Confirm"}
        destructive={pending?.destructive ?? true}
        onConfirm={() => close(true)}
      />
    </ConfirmContext.Provider>
  );
}

// defaultOptions seeds the common case; the returned function takes a
// partial override — useConfirm({title: "Delete this record?"}) then later
// `if (await confirm())`, or `await confirm({title: "Delete Acme Corp?"})`
// for a title that depends on which row was clicked.
export function useConfirm(defaultOptions?: ConfirmOptions) {
  const open = useContext(ConfirmContext);
  if (!open) throw new Error("useConfirm must be used within <ConfirmProvider>");
  return useCallback(
    (title: string, override?: Partial<ConfirmOptions>) => open({ ...defaultOptions, ...override, title }),
    [open, defaultOptions],
  );
}
