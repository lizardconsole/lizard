"use client";

import * as React from "react";
import { type CSSProperties } from "react";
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
import { useIsMobile } from "@/hooks/use-mobile";
import { useVisualViewportHeight } from "@/hooks/use-visual-viewport-height";
import { Button } from "@/components/ui/button";
import { XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type DialogMode = "dialog" | "drawer";

const DialogModeContext = React.createContext<DialogMode>("dialog");

function useDialogMode(): DialogMode {
  return React.useContext(DialogModeContext);
}

interface DialogRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean | "trap-focus";
  children?: React.ReactNode;
}

function DialogRoot({ children, open, defaultOpen, onOpenChange, modal }: DialogRootProps) {
  const isMobile = useIsMobile();
  const mode: DialogMode = isMobile ? "drawer" : "dialog";
  const handleOpenChange = onOpenChange ? (next: boolean) => onOpenChange(next) : undefined;
  return (
    <DialogModeContext.Provider value={mode}>
      {mode === "drawer" ? (
        <Drawer
          swipeDirection="down"
          showSwipeHandle
          open={open}
          defaultOpen={defaultOpen}
          onOpenChange={handleOpenChange}
          modal={modal}
        >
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

function DialogTrigger(props: Omit<React.ComponentProps<typeof UiDialogTrigger>, "handle">) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerTrigger {...props} /> : <UiDialogTrigger {...props} />;
}

function DialogHeader(props: React.ComponentProps<typeof UiDialogHeader>) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerHeader {...props} /> : <UiDialogHeader {...props} />;
}

function DialogFooter({ showCloseButton, ...props }: React.ComponentProps<typeof UiDialogFooter>) {
  const mode = useDialogMode();
  return mode === "drawer" ? (
    <DrawerFooter {...props} />
  ) : (
    <UiDialogFooter showCloseButton={showCloseButton ?? false} {...props} />
  );
}

function DialogTitle(props: React.ComponentProps<typeof UiDialogTitle>) {
  const mode = useDialogMode();
  return mode === "drawer" ? <DrawerTitle {...props} /> : <UiDialogTitle {...props} />;
}

function DialogDescription(props: React.ComponentProps<typeof UiDialogDescription>) {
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

function resolveDialogBox({ size = "sm", resizable = false, width, height, minWidth, minHeight }: DialogBoxOptions): {
  className: string;
  style: React.CSSProperties;
} {
  const hasCustomBox = resizable || width !== undefined || height !== undefined;
  if (!hasCustomBox) {
    return {
      className: cn("w-full max-w-[94vw] max-h-[90vh] overflow-y-auto scrollbar-thin", DIALOG_SIZES[size]),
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
  const classes: string[] = ["overflow-y-auto scrollbar-thin"];
  if (resizable) classes.push("top-[5vh] translate-y-0 resize overflow-auto");
  return { className: cn(...classes), style };
}

export interface DialogProps extends DialogBoxOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  closable?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  footer,
  closable = true,
  className,
  children,
  ...box
}: DialogProps) {
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={closable} className={className} {...box}>
        {(title || description) && (
          <DialogHeader>
            {title && <DialogTitle>{title}</DialogTitle>}
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
        )}
        {children}
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </DialogRoot>
  );
}

export interface DialogContentProps
  extends DialogBoxOptions, Omit<React.ComponentProps<typeof BaseDialogContent>, keyof DialogBoxOptions> {}

export function DialogContent({
  className,
  style,
  showCloseButton = true,
  fullScreen = false,
  children,
  ...rest
}: DialogContentProps) {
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

  const fullScreenHeight =
    visualViewportHeight != null ? `${Math.max(visualViewportHeight - 32, 0)}px` : "calc(100dvh - 2rem)";

  return (
    <DrawerContent
      style={
        fullScreen
          ? ({
              "--drawer-height": fullScreenHeight,
              "--drawer-content-max-height": fullScreenHeight,
            } as React.CSSProperties)
          : undefined
      }
    >
      {showCloseButton && (
        <DrawerClose render={<Button variant="ghost" className="absolute top-2 right-2 z-10" size="icon-sm" />}>
          <XIcon />
          <span className="sr-only">Close</span>
        </DrawerClose>
      )}
      <div className={cn("flex-1 min-h-0 overflow-y-auto", fullScreen ? "flex flex-col" : "p-4", className)}>
        {children}
      </div>
    </DrawerContent>
  );
}

export {
  DialogRoot,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
  DialogTrigger,
  DialogPortal,
  DialogOverlay,
};
