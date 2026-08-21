"use client";

// The styled primitive from ui/button, plus: return a promise from onClick and
// it shows a pending state and toasts a failure. Return nothing and it's the
// primitive.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button as BaseButton } from "@/components/ui/button";
import { isAbortError } from "@/lib/is-abort-error";

type BaseProps = React.ComponentProps<typeof BaseButton>;

interface ButtonProps extends Omit<BaseProps, "onClick"> {
  // Return a promise and the button handles the pending state and the toast.
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => unknown;
  // Supply this and the button stays live while pending, becoming its own stop
  // control: same element, same place, clicking it cancels. For work that can
  // actually be abandoned — a request against a customer database, not an
  // internal write that returns either way.
  onCancel?: () => void;
  // What the button says once it's cancellable. Say what the click does, not
  // what's happening ("Cancel test", not "Testing…") — the spinner already
  // reports the second.
  cancelLabel?: string;
}

export function Button({ onClick, onCancel, cancelLabel = "Cancel", disabled, children, ...props }: ButtonProps) {
  const [pending, setPending] = useState(false);
  // A click can outlive its button (a save that navigates away).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const cancellable = pending && Boolean(onCancel);

  async function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    // A second click on a cancellable button is the cancel. Without onCancel a
    // pending button is inert, as before.
    if (pending) {
      onCancel?.();
      return;
    }
    const result = onClick?.(event);
    if (!isPromise(result)) return;

    setPending(true);
    try {
      await result;
    } catch (e) {
      // Cancelling via onCancel rejects the same promise. The user knows they
      // did it, so it isn't news worth toasting.
      if (!isAbortError(e)) toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setPending(false);
    }
  }

  return (
    <BaseButton
      {...props}
      aria-busy={pending || undefined}
      // Stays clickable while pending when there's something to cancel — the
      // click is the cancel. Otherwise pending means inert, as before.
      disabled={disabled || (pending && !onCancel)}
      onClick={handleClick as BaseProps["onClick"]}
    >
      {pending && <Loader2 className="animate-spin" />}
      {cancellable ? cancelLabel : children}
    </BaseButton>
  );
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as Promise<unknown> | undefined)?.then === "function";
}
