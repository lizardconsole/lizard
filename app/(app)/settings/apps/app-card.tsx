import type { AppSummary } from "@/lib/types/app";
import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

interface AppCardProps {
  app: AppSummary;
  showOwner?: boolean;
}

export function AppCard({ app, showOwner = false }: AppCardProps) {
  return (
    <Link href={`/settings/apps/${app.id}`}>
      <Card className="h-full px-5 py-4 gap-2 transition-shadow hover:ring-1 hover:ring-primary">
        <div className="flex items-center gap-2 min-w-0">
          <KeyRound className="size-4 shrink-0" />
          <span className="font-medium truncate">{app.name}</span>
          <Badge variant="secondary" className="ml-auto shrink-0 capitalize">
            {app.role}
          </Badge>
        </div>
        <span className="text-xs text-muted-foreground">
          {count(app.connectionCount, "connection")} · {count(app.keyCount, "active key")}
        </span>
        {showOwner && <span className="text-xs text-muted-foreground">Owned by {app.owner.name}</span>}
      </Card>
    </Link>
  );
}
