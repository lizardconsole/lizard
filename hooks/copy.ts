import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { copyText } from "@/lib/clipboard";
import { useTimeout } from "@/hooks/timer";

export enum CopyState {
  Idle,
  Copying,
  Copied,
  Failed,
}

export interface UseCopyOptions {
  resetMs?: number;
}

export function useCopy({ resetMs = 1500 }: UseCopyOptions = {}) {
  const [state, setState] = useState(CopyState.Idle);
  useTimeout(() => setState(CopyState.Idle), {
    delay: resetMs,
    enabled: state === CopyState.Copied || state === CopyState.Failed,
  });

  async function copy(text: string) {
    setState(CopyState.Copying);
    try {
      await copyText(text);
      setState(CopyState.Copied);
    } catch (e) {
      setState(CopyState.Failed);
      toast.error(errorMessage(e));
    }
  }
  copy.state = CopyState;

  return [state, copy] as const;
}
