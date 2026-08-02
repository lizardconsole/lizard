"use client";

// The styled primitive from ui/button, plus: return a promise from onClick and
// it shows a pending state and toasts a failure. Return nothing and it's the
// primitive.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button as BaseButton } from "@/components/ui/button";

type BaseProps = React.ComponentProps<typeof BaseButton>;

interface ButtonProps extends Omit<BaseProps, "onClick"> {
  // Return a promise and the button handles the pending state and the toast.
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => unknown;
}

export function Button({ onClick, disabled, children, ...props }: ButtonProps) {
  const [pending, setPending] = useState(false);
  // A click can outlive its button (a save that navigates away).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  async function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    if (pending) return;
    const result = onClick?.(event);
    if (!isPromise(result)) return;

    setPending(true);
    try {
      await result;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) setPending(false);
    }
  }

  return (
    <BaseButton
      {...props}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      onClick={handleClick as BaseProps["onClick"]}
    >
      {pending && <Loader2 className="animate-spin" />}
      {children}
    </BaseButton>
  );
}

function isPromise(value: unknown): value is Promise<unknown> {
  return typeof (value as Promise<unknown> | undefined)?.then === "function";
}
