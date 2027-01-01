import type { ReactNode } from "react";
import { CircleSlash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface NullValueProps {
  children?: ReactNode;
  className?: string;
}

export function NullValue({ children = <CircleSlash2 aria-label="null" />, className }: NullValueProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge variant="outline" className={cn("text-muted-foreground", className)}>
            {children}
          </Badge>
        }
      />
      <TooltipContent>null</TooltipContent>
    </Tooltip>
  );
}
