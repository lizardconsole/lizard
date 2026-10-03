import { Badge } from "@/components/ui/badge";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { tagChipStyle } from "@/lib/data/tag-colors";
import type { ConnectionOption } from "@/components/connections/use-connections";

interface SelectedConnectionsProps {
  connections: ConnectionOption[];
}

export function SelectedConnections({ connections }: SelectedConnectionsProps) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
      {connections.map((conn) => (
        <div key={conn.id} className="flex items-center justify-between gap-2.5 p-2.5 rounded-lg border border-border bg-muted/30">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="shrink-0 grid place-items-center size-7 rounded border bg-background border-border">
              <EngineIcon engine={conn.engine} className="size-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-medium text-[13px] truncate">{conn.label}</span>
                <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                  {ENGINE_LABELS[conn.engine] || conn.engine}
                </Badge>
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                {conn.database} • {conn.name}
              </div>
            </div>
          </div>
          {conn.tags && conn.tags.length > 0 && (
            <div className="flex items-center gap-1 shrink-0">
              {conn.tags.slice(0, 2).map((t) => (
                <Badge key={t} variant="secondary" style={tagChipStyle(t)} className="text-[10px] py-0 px-1.5">
                  {t}
                </Badge>
              ))}
              {conn.tags.length > 2 && (
                <Badge variant="secondary" className="text-[10px] py-0 px-1">
                  +{conn.tags.length - 2}
                </Badge>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
