"use client";

// House dialog — every dialog in the app used to hand-assemble Root +
// Content + Header + Title itself, each inventing its own width/height/
// resize/scroll className+style block along the way (a dozen near-duplicate
// incantations spread across as many files, drifting further apart every
// time one got tweaked). This is the one component new dialogs should reach
// for: pass `title`/`footer`/`size` and it assembles the rest. shadcn's own
// primitives (components/ui/dialog.tsx) stay untouched underneath — also
// re-exported here (as DialogRoot/DialogContent/...) for the few dialogs
// with a genuinely custom header (tabs instead of a title, an action button
// inline with it) that don't fit the title/footer shape.
//
// Usage:
//   <Dialog open={open} onOpenChange={setOpen} title="Visualize result" size="lg">...</Dialog>
//   <Dialog open={open} onOpenChange={setOpen} title="Row details" resizable>...</Dialog>
//   <Dialog open={open} onOpenChange={setOpen} title="Import CSV" width={640} height={480}>...</Dialog>
//
// Escape hatch (custom header):
//   import { DialogRoot, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import * as React from "react";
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
    <UiDialogFooter showCloseButton={showCloseButton} {...props} />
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

// Max-width presets — replaces the pixel values every call site used to
// invent for itself. Add a new preset here rather than an ad hoc className
// override if a dialog doesn't fit; the point is one scale, not zero rules.
const DIALOG_SIZES = {
  sm: "sm:max-w-sm", // shadcn's own default — a short confirmation/form (e.g. "save current view")
  md: "sm:max-w-lg", // a normal single-column form (e.g. widget options editor)
  lg: "sm:max-w-3xl", // a wider form, or a chart + side panel layout (e.g. Visualize, reference picker)
  xl: "sm:max-w-5xl", // a data-dense two-pane modal (e.g. dashboard panel editor)
  full: "sm:max-w-[95vw]", // as wide as it can reasonably go
} as const;

export type DialogSize = keyof typeof DIALOG_SIZES;

interface DialogBoxOptions {
  size?: DialogSize;
  // Lets the user drag-resize the dialog (bottom-right handle) — for content
  // whose ideal size varies a lot by data (a JSON row, a long option list).
  // Anchored near the top instead of dead-center, so growing it doesn't push
  // off both edges of the viewport.
  resizable?: boolean;
  // A fixed initial box instead of the `size` preset scale — used alone for
  // a dialog with one genuinely correct size (e.g. the CSV import form), or
  // together with `resizable` as that mode's starting box.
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

// Sizing is expressed as Tailwind classes, not raw inline styles — but a
// literal `w-[${value}]` template can't work for a genuinely runtime value
// (a prop, or one of DEFAULT_RESIZABLE_BOX's computed defaults): Tailwind
// only generates CSS for arbitrary-value classes it can see as a complete,
// static string at build time, so an interpolated one would sit in the DOM
// with no matching rule. The fix is Tailwind's own documented escape hatch
// for this — a static class referencing a CSS custom property
// (`w-[var(--dialog-w)]`), with only the *value* (never the property)
// carried at runtime via inline style. The class is real, scannable Tailwind;
// the number is the only thing that's dynamic.
const BOX_VARS = {
  width: "--dialog-w",
  height: "--dialog-h",
  minWidth: "--dialog-min-w",
  minHeight: "--dialog-min-h",
} as const;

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
  const style: Record<string, string> = {};
  // BaseDialogContent's own default className carries a hardcoded
  // `sm:max-w-sm` (its plain, non-custom-box cap) that a custom box must
  // override too, not just the unprefixed max-w below — otherwise it wins at
  // the sm breakpoint and up (later in Tailwind's generated stylesheet than
  // an unprefixed utility), silently capping width to 24rem while height,
  // with no competing `sm:max-h-*` rule, resizes freely.
  const classes: string[] = ["max-w-[95vw] sm:max-w-[95vw] max-h-[95vh] overflow-y-auto scrollbar-thin"];
  if (box.width !== undefined) {
    style[BOX_VARS.width] = toCssValue(box.width);
    classes.push(`w-[var(${BOX_VARS.width})]`);
  }
  if (box.height !== undefined) {
    style[BOX_VARS.height] = toCssValue(box.height);
    classes.push(`h-[var(${BOX_VARS.height})]`);
  }
  if (box.minWidth !== undefined) {
    style[BOX_VARS.minWidth] = toCssValue(box.minWidth);
    classes.push(`min-w-[var(${BOX_VARS.minWidth})]`);
  }
  if (box.minHeight !== undefined) {
    style[BOX_VARS.minHeight] = toCssValue(box.minHeight);
    classes.push(`min-h-[var(${BOX_VARS.minHeight})]`);
  }
  if (resizable) classes.push("top-[5vh] translate-y-0 resize overflow-auto");
  return { className: cn(...classes), style: style as React.CSSProperties };
}

export interface DialogProps extends DialogBoxOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  // Shows the top-right X close button — default on. Turn off for a dialog
  // that must be dismissed through an explicit footer action instead.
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
  size,
  resizable,
  width,
  height,
  minWidth,
  minHeight,
  className,
  children,
}: DialogProps) {
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={closable}
        size={size}
        resizable={resizable}
        width={width}
        height={height}
        minWidth={minWidth}
        minHeight={minHeight}
        className={className}
      >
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

// Escape hatch for a dialog with a genuinely custom header (tabs instead of
// a title, an action button inline with it) — same size/resizable box logic
// as <Dialog>, but composed by hand alongside DialogRoot/DialogHeader/...
export interface DialogContentProps
  extends DialogBoxOptions, Omit<React.ComponentProps<typeof BaseDialogContent>, keyof DialogBoxOptions> {}

export function DialogContent({
  size,
  resizable,
  width,
  height,
  minWidth,
  minHeight,
  className,
  style,
  showCloseButton = true,
  fullScreen = false,
  children,
  ...props
}: DialogContentProps) {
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
    const box = resolveDialogBox({ size, resizable, width, height, minWidth, minHeight });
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
