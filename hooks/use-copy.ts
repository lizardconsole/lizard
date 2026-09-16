import { useState } from "react";
import { copyText } from "@/lib/clipboard";
import { useTimeout } from "@/hooks/use-timeout";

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
    setState((await copyText(text)) ? CopyState.Copied : CopyState.Failed);
  }
  copy.state = CopyState;

  return [state, copy] as const;
}
