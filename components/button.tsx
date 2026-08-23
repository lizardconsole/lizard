"use client";

// The styled primitive from ui/button, plus: return a promise from onClick and
// it shows a pending state and toasts a failure. Return nothing and it's the
// primitive.
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button as BaseButton } from "@/components/ui/button";
import { isAbortError } from "@/lib/is-abort-error";
import { useControllableState } from "@/hooks/use-controllable-state";

type BaseProps = React.ComponentProps<typeof BaseButton>;

interface ButtonProps extends Omit<BaseProps, "onClick"> {
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => unknown;

  onCancel?: () => void;

  cancelLabel?: string;

  pending?: boolean;
}

export function Button({
  onClick,
  onCancel,
  cancelLabel,
  disabled,
  children,
  pending: controlledPending,
  ...props
}: ButtonProps) {
  const [pending, setPending] = useControllableState(controlledPending, false);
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
    if (props.type === "submit") event.preventDefault();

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
      {cancellable && cancelLabel ? cancelLabel : children}
    </BaseButton>
  );
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as Promise<unknown> | undefined)?.then === "function";
}
