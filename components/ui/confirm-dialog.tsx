"use client";

// One confirm-delete dialog, reused everywhere something asks "are you
// sure" before an irreversible action — was copy-pasted per call site
// (connections, dashboards, teams, users), which is exactly the kind of
// drift that makes one of them quietly diverge from the rest.
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description: React.ReactNode;
  confirmLabel: string;
  // Shown on the confirm button while onConfirm is in flight — defaults to
  // "<confirmLabel>…".
  pendingLabel?: string;
  pending?: boolean;
  onConfirm: () => void;
  // Every current use is a delete; false switches the confirm button to the
  // default (non-destructive) variant for a confirm that isn't one.
  destructive?: boolean;
  // Larger than the default "sm" for a description that needs the room.
  size?: "default" | "sm";
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending = false,
  onConfirm,
  destructive = true,
  size = "sm",
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size={size}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : "default"} disabled={pending} onClick={onConfirm}>
            {pending ? (pendingLabel ?? `${confirmLabel}…`) : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
