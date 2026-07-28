// A local change applied immediately, with the real server call deferred so
// "Undo" can cancel it before it ever reaches the database — same idea as
// the dashboard/panel delete-undo toasts, generalized for any optimistic
// change (not just deletes) that a caller can express as apply/revert/commit.
import { toast } from "sonner";

export const UNDO_DELAY_MS = 5000;

interface Pending {
  timeout: ReturnType<typeof setTimeout>;
  revert: () => void;
}

// Keyed by caller-chosen id. Module-level, not component state: a setTimeout
// survives unmount, but if the id→timeout mapping lived in useState/useRef,
// navigating away before the undo window closes would lose track of the
// still-pending commit.
const pending = new Map<string, Pending>();

export function undoableAction({
  id,
  message,
  apply,
  revert,
  commit,
}: {
  // Identifies what's being changed (e.g. a row's primary key) — a second
  // action on the same id before the first commits cancels the first rather
  // than stacking two pending commits for one thing.
  id: string;
  message: string;
  apply: () => void;
  revert: () => void;
  commit: () => Promise<void> | void;
}) {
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
