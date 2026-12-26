"use client";

import { createContext, useContext, type CSSProperties, type ReactNode, type ComponentProps } from "react";
import {
  Dialog as UiDialogRoot,
  DialogContent as BaseDialogContent,
  DialogHeader as UiDialogHeader,
  DialogTitle as UiDialogTitle,
  DialogDescription as UiDialogDescription,
  DialogFooter as UiDialogFooter,
  DialogClose,
  DialogTrigger as UiDialogTrigger,
  DialogPortal,
  DialogOverlay,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerClose,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
} from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/mobile";
import { useVisualViewportHeight } from "@/hooks/visual-viewport-height";
import { Button } from "@/components/ui/button";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type DialogMode = "dialog" | "drawer";

const DialogModeContext = createContext<DialogMode>("dialog");

interface DialogBox {
  className: string;
  style: CSSProperties;
}

function useDialogMode(): DialogMode {
  return useContext(DialogModeContext);
}

interface DialogRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?(open: boolean): void;
  modal?: boolean | "trap-focus";
  dismissOnEscape?: boolean;
  children?: ReactNode;
}

interface OpenChangeDetails {
  reason: string;
  cancel(): void;
}

const ESCAPE_KEY = "escape-key";

function DialogRoot({ children, open, defaultOpen, onOpenChange, modal, dismissOnEscape = true }: DialogRootProps) {
  const isMobile = useIsMobile();
  const mode: DialogMode = isMobile ? "drawer" : "dialog";

  function handleOpenChange(next: boolean, details: OpenChangeDetails) {
    if (!next && !dismissOnEscape && details.reason === ESCAPE_KEY) {
      details.cancel();
      return;
    }
    onOpenChange?.(next);
  }

  return (
    <DialogModeContext.Provider value={mode}>
      {mode === "drawer" ? (
        <Drawer swipeDirection="down" showSwipeHandle open={open} defaultOpen={defaultOpen} onOpenChange={handleOpenChange} modal={modal}>
          {children}
        </Drawer>
      ) : (
        <UiDialogRoot open={open} defaultOpen={defaultOpen} onOpenChange={handleOpenChange} modal={modal}>
          {children}
        </UiDialogRoot>
      )}
    </DialogModeContext.Provider>
  );
}

function DialogTrigger(props: Omit<ComponentProps<typeof UiDialogTrigger>, "handle">) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerTrigger {...props} /> : <UiDialogTrigger {...props} />;
}

function DialogHeader(props: ComponentProps<typeof UiDialogHeader>) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerHeader {...props} /> : <UiDialogHeader {...props} />;
}

function DialogFooter({ showCloseButton, ...props }: ComponentProps<typeof UiDialogFooter>) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerFooter {...props} /> : <UiDialogFooter showCloseButton={showCloseButton ?? false} {...props} />;
}

function DialogTitle(props: ComponentProps<typeof UiDialogTitle>) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerTitle {...props} /> : <UiDialogTitle {...props} />;
}

function DialogDescription(props: ComponentProps<typeof UiDialogDescription>) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerDescription {...props} /> : <UiDialogDescription {...props} />;
}

const DIALOG_SIZES = {
  sm: "sm:max-w-sm",
  md: "sm:max-w-lg",
  lg: "sm:max-w-3xl",
  xl: "sm:max-w-5xl",
  full: "sm:max-w-[95vw]",
} as const;

export type DialogSize = keyof typeof DIALOG_SIZES;

interface DialogBoxOptions {
  size?: DialogSize;
  resizable?: boolean;
  width?: number | string;
  height?: number | string;
  minWidth?: number | string;
  minHeight?: number | string;
}

const DEFAULT_RESIZABLE_BOX = {
  width: "min(90vw, 56rem)",
  height: "min(80vh, 40rem)",
  minWidth: 360,
  minHeight: 220,
};

function toCssValue(v: number | string): string {
  return typeof v === "number" ? `${v}px` : v;
}

function resolveDialogBox({ size = "sm", resizable = false, width, height, minWidth, minHeight }: DialogBoxOptions): DialogBox {
  const hasCustomBox = resizable || width !== undefined || height !== undefined;
  if (!hasCustomBox) {
    return {
      className: cn("w-full max-w-[94vw] max-h-[90vh]", DIALOG_SIZES[size]),
      style: {},
    };
  }
  const box = resizable
    ? {
        width: width ?? DEFAULT_RESIZABLE_BOX.width,
        height: height ?? DEFAULT_RESIZABLE_BOX.height,
        minWidth: minWidth ?? DEFAULT_RESIZABLE_BOX.minWidth,
        minHeight: minHeight ?? DEFAULT_RESIZABLE_BOX.minHeight,
      }
    : { width, height, minWidth, minHeight };
  const style: CSSProperties = { maxWidth: "95vw", maxHeight: "95vh" };
  if (box.width !== undefined) style.width = toCssValue(box.width);
  if (box.height !== undefined) style.height = toCssValue(box.height);
  if (box.minWidth !== undefined) style.minWidth = toCssValue(box.minWidth);
  if (box.minHeight !== undefined) style.minHeight = toCssValue(box.minHeight);
  const classes: string[] = [];
  if (resizable) classes.push("top-[5vh] translate-y-0 resize");
  return { className: cn(...classes), style };
}

export interface DialogProps extends DialogBoxOptions {
  open: boolean;
  onOpenChange(open: boolean): void;
  title?: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  closable?: boolean;
  className?: string;
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, description, footer, closable = true, className, children, ...box }: DialogProps) {
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={closable} className={cn("flex flex-col p-0 gap-0 overflow-hidden", className)} {...box}>
        {(title || description) && (
          <DialogHeader className="shrink-0 border-b border-border/40 px-4 py-3 pr-8">
            {title && <DialogTitle className="text-sm font-semibold">{title}</DialogTitle>}
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
        )}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 scrollbar-thin">{children}</div>
        {footer && (
          <DialogFooter className="m-0 shrink-0 border-t bg-muted/50 px-4 py-3 sm:flex-row sm:justify-end rounded-b-xl">
            {footer}
          </DialogFooter>
        )}
      </DialogContent>
    </DialogRoot>
  );
}

export interface DialogContentProps extends DialogBoxOptions, Omit<ComponentProps<typeof BaseDialogContent>, keyof DialogBoxOptions> {}

export function DialogContent({ className, style, showCloseButton = true, fullScreen = false, children, ...rest }: DialogContentProps) {
  const { size, resizable, width, height, minWidth, minHeight, ...props } = rest;
  const boxOptions: DialogBoxOptions = {};
  if (size !== undefined) boxOptions.size = size;
  if (resizable !== undefined) boxOptions.resizable = resizable;
  if (width !== undefined) boxOptions.width = width;
  if (height !== undefined) boxOptions.height = height;
  if (minWidth !== undefined) boxOptions.minWidth = minWidth;
  if (minHeight !== undefined) boxOptions.minHeight = minHeight;
  const mode = useDialogMode();
  const visualViewportHeight = useVisualViewportHeight();

  if (mode === "dialog") {
    if (fullScreen) {
      return (
        <BaseDialogContent className={className} style={style} showCloseButton={showCloseButton} fullScreen {...props}>
          {children}
        </BaseDialogContent>
      );
    }
    const box = resolveDialogBox(boxOptions);
    return (
      <BaseDialogContent
        className={cn(box.className, className)}
        style={{ ...box.style, ...style }}
        showCloseButton={showCloseButton}
        {...props}
      >
        {children}
      </BaseDialogContent>
    );
  }

  const fullScreenHeight = visualViewportHeight != null ? `${Math.max(visualViewportHeight - 32, 0)}px` : "calc(100dvh - 2rem)";

  return (
    <DrawerContent
      style={
        fullScreen
          ? ({
              "--drawer-height": fullScreenHeight,
              "--drawer-content-max-height": fullScreenHeight,
            } as CSSProperties)
          : undefined
      }
    >
      {showCloseButton && (
        <DrawerClose render={<Button variant="ghost" className="absolute top-2 right-2 z-10" size="icon-sm" />}>
          <XIcon />
          <span className="sr-only">Close</span>
        </DrawerClose>
      )}
      <div className={cn("flex-1 min-h-0 overflow-y-auto", fullScreen ? "flex flex-col" : "p-4", className)}>{children}</div>
    </DrawerContent>
  );
}

export { DialogRoot, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose, DialogTrigger, DialogPortal, DialogOverlay };
