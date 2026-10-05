import type { LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface SwitchItemProps {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  countBadge?: React.ReactNode;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
  disabled?: boolean;
}

export function SwitchItem({ id, icon: Icon, title, description, countBadge, checked, onCheckedChange, disabled }: SwitchItemProps) {
  return (
    <div
      className={`flex items-start justify-between gap-4 p-3.5 rounded-lg border transition-all ${
        checked ? "bg-muted/40 border-primary/20" : "bg-card border-border/60 hover:border-border"
      } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={`shrink-0 p-2 rounded-md border mt-0.5 ${
            checked ? "bg-primary/10 text-primary border-primary/20" : "bg-muted text-muted-foreground border-border/80"
          }`}
        >
          <Icon className="size-4" />
        </div>
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Label htmlFor={id} className="text-[13.5px] cursor-pointer">
              {title}
            </Label>
            {countBadge}
          </div>
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="pt-0.5 shrink-0">
        <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      </div>
    </div>
  );
}

interface CountBadgeProps {
  count: number;
  label: string;
}

export function CountBadge({ count, label }: CountBadgeProps) {
  if (count <= 0) return null;
  return (
    <Badge variant="secondary" className="text-[11px] py-0">
      {count} {label}
    </Badge>
  );
}
