"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Loader2, type LucideIcon } from "lucide-react";
import { Button as BaseButton } from "@/components/ui/button";
import { isAbortError } from "@/lib/errors";
import { useControllableState } from "@/hooks/state";

type BaseProps = React.ComponentProps<typeof BaseButton>;

interface ButtonProps extends Omit<BaseProps, "onClick"> {
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => unknown;

  onCancel?: () => void;

  cancelLabel?: string;

  pending?: boolean;

  icon?: LucideIcon;
}

export function Button({
  onClick,
  onCancel,
  cancelLabel,
  disabled,
  children,
  pending: controlledPending,
  icon: Icon,
  ...props
}: ButtonProps) {
  const [pending, setPending] = useControllableState(controlledPending, false);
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
      if (!isAbortError(e)) toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setPending(false);
    }
  }

  return (
    <BaseButton
      {...props}
      aria-busy={pending || undefined}
      disabled={disabled || (pending && !onCancel)}
      onClick={handleClick as BaseProps["onClick"]}
    >
      {pending ? <Loader2 className="animate-spin" /> : Icon && <Icon />}
      {cancellable && cancelLabel ? cancelLabel : children}
    </BaseButton>
  );
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as Promise<unknown> | undefined)?.then === "function";
}
