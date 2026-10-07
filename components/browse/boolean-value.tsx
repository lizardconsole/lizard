import { Check, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { toBoolean } from "@/lib/data/widgets";
import { cn } from "@/lib/utils";

export function isBooleanField(widget: string | undefined, value: unknown): boolean {
  return widget === "toggle" || typeof value === "boolean";
}

interface BooleanValueProps {
  value: unknown;
  variant?: "icon" | "pill" | "tag";
  className?: string;
}

export function BooleanValue({ value, variant = "pill", className }: BooleanValueProps) {
  const truthy = typeof value === "boolean" ? value : toBoolean(value);
  const icon = truthy ? (
    <Check className="size-3.5 text-green-600 dark:text-green-500" />
  ) : (
    <X className="size-3.5 text-muted-foreground" />
  );

  if (variant === "tag") {
    return (
      <span className={className ?? "tag"} style={{ color: truthy ? "var(--success)" : "var(--muted-foreground)", fontSize: 11 }}>
        {truthy ? (
          <>
            <Check className="size-3.5" /> true
          </>
        ) : (
          <>
            <X className="size-3.5" /> false
          </>
        )}
      </span>
    );
  }

  const content =
    variant === "pill" ? (
      <Badge variant="outline" className={cn("gap-1 w-13", { "border-success": truthy }, className)}>
        {icon}
        {truthy ? "Yes" : "No"}
      </Badge>
    ) : (
      icon
    );

  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex">{content}</span>} />
      <TooltipContent>{truthy ? "true" : "false"}</TooltipContent>
    </Tooltip>
  );
}
