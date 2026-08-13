"use client";

// The busy/error/try-catch-finally shape around a form submit was
// hand-rolled identically in EditTeamForm, CreateTeamForm, EditUserForm, and
// CreateUserForm (teams-tab.tsx, users-tab.tsx) — this is that shape, once.
// `run` takes a fresh closure per call (not a single fn passed to the hook)
// so it can close over whatever the form's current field values are at
// submit time.
import { useState } from "react";

export function useAsyncSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, setError, run };
}
