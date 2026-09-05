"use client";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

export interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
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
    const { promise, resolve } = Promise.withResolvers<boolean>();
    setPending({ ...options, resolve });
    return promise;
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

// defaultOptions seeds everything but the title, which the returned
// function always supplies fresh per call (a count, a row's name, ...) —
// useConfirm({description: "This can't be undone."}) then later
// `if (await confirm(\`Delete ${n} rows?\`))`.
export function useConfirm(defaultOptions?: Partial<Omit<ConfirmOptions, "title">>) {
  const open = useContext(ConfirmContext);
  if (!open) throw new Error("useConfirm must be used within <AlertProvider>");
  return useCallback(
    (title: string, override?: Partial<ConfirmOptions>) => open({ ...defaultOptions, ...override, title }),
    [open, defaultOptions],
  );
}
