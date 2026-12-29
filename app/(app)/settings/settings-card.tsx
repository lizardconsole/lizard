"use client";

import Link from "next/link";
import { Pin, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSettingsPins } from "@/components/hooks";
import { cn } from "@/lib/utils";

interface SettingsCardProps {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
}

export function SettingsCard({ href, icon: Icon, title, description }: SettingsCardProps) {
  const { isPinned, toggle, isPending } = useSettingsPins();
  const pinned = isPinned(href);
  const pinLabel = pinned ? `Unpin ${title} from sidebar` : `Pin ${title} to sidebar`;

  return (
    <div className="relative panel px-5 py-4 flex items-start gap-3 transition-shadow duration-200 ease-out hover:ring-1 hover:ring-primary">
      <Link href={href} aria-label={title} className="absolute inset-0" />
      <div className="shrink-0 grid place-items-center size-9 rounded-lg border bg-muted">
        <Icon className="size-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-[14px]">{title}</div>
        <p className="text-[12.5px] mt-0.5 text-muted-foreground">{description}</p>
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className="relative z-10 -mr-2 -mt-1"
        aria-label={pinLabel}
        title={pinLabel}
        aria-pressed={pinned}
        disabled={isPending}
        onClick={() => toggle({ href, label: title })}
      >
        <Pin className={cn("size-3.5", pinned ? "fill-current text-primary" : "text-muted-foreground")} />
      </Button>
    </div>
  );
}
