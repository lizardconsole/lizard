import { toast } from "sonner";

export const UNDO_DELAY_MS = 5000;

interface Pending {
  timeout: ReturnType<typeof setTimeout>;
  revert(): void;
}

const pending = new Map<string, Pending>();

interface UndoableActionOptions {
  id: string;
  message: string;
  apply(): void;
  revert(): void;
  commit(): Promise<void> | void;
}

export function undoableAction({ id, message, apply, revert, commit }: UndoableActionOptions) {
  const existing = pending.get(id);
  if (existing) clearTimeout(existing.timeout);

  apply();

  const timeout = setTimeout(async () => {
    pending.delete(id);
    try {
      await commit();
    } catch (e) {
      revert();
      toast.error(e instanceof Error ? e.message : "Failed to save change");
    }
  }, UNDO_DELAY_MS);
  pending.set(id, { timeout, revert });

  toast(message, {
    duration: UNDO_DELAY_MS,
    action: {
      label: "Undo",
      onClick: () => {
        const p = pending.get(id);
        if (p) {
          clearTimeout(p.timeout);
          pending.delete(id);
        }
        revert();
      },
    },
  });
}
