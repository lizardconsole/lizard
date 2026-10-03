import { Bookmark, FileSpreadsheet, Link2, MessageSquare, Sliders, Sparkles, Tag, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { CleanupStats } from "@/lib/metadata/store";
import type { CleanupParams, SetCleanupParams } from "./cleanup-params";
import { CountBadge, SwitchItem } from "./switch-item";

interface ConnectionSwitchesProps {
  params: CleanupParams;
  setParams: SetCleanupParams;
  stats: CleanupStats | undefined;
}

export function ConnectionSwitches({ params, setParams, stats }: ConnectionSwitchesProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <SwitchItem
        id="clean-labels"
        icon={Sparkles}
        title="Custom Labels & Descriptions"
        description="Reset connection custom title and description, and clear custom display labels/notes on tables and columns."
        countBadge={
          stats?.hasLabel || stats?.hasDescription ? (
            <Badge variant="secondary" className="text-[11px] py-0">
              Customized
            </Badge>
          ) : undefined
        }
        checked={params.labels}
        onCheckedChange={(checked) => setParams({ labels: checked })}
      />
      <SwitchItem
        id="clean-tags"
        icon={Tag}
        title="Connection & Table Tags"
        description="Remove all tags assigned to selected connection(s) and clear tag assignments on individual tables."
        countBadge={<CountBadge count={(stats?.connectionTagsCount ?? 0) + (stats?.tableTagsCount ?? 0)} label="tags" />}
        checked={params.tags}
        onCheckedChange={(checked) => setParams({ tags: checked })}
      />
      <SwitchItem
        id="clean-preferences"
        icon={Sliders}
        title="User Preferences & Views"
        description="Reset query history, personal table sort/filter states, and column visibility settings for selected connection(s)."
        countBadge={
          <CountBadge
            count={(stats?.userConnPrefsCount ?? 0) + (stats?.userTablePrefsCount ?? 0) + (stats?.userColumnPrefsCount ?? 0)}
            label="saved"
          />
        }
        checked={params.preferences}
        onCheckedChange={(checked) => setParams({ preferences: checked })}
      />
      <SwitchItem
        id="clean-overrides"
        icon={FileSpreadsheet}
        title="Schema Overrides & Widgets"
        description="Reset table visibility (hidden flags), searchable flags, custom PKs, and column widgets/readonly flags."
        countBadge={<CountBadge count={(stats?.tableOverridesCount ?? 0) + (stats?.columnOverridesCount ?? 0)} label="overrides" />}
        checked={params.overrides}
        onCheckedChange={(checked) => setParams({ overrides: checked })}
      />
      <SwitchItem
        id="clean-vfk"
        icon={Link2}
        title="Virtual Foreign Keys"
        description="Delete all virtual foreign keys and manual relationships connecting into or out of the selected databases."
        countBadge={<CountBadge count={stats?.virtualFksCount ?? 0} label="relations" />}
        checked={params.virtualFks}
        onCheckedChange={(checked) => setParams({ virtualFks: checked })}
      />
      <SwitchItem
        id="clean-savedviews"
        icon={Bookmark}
        title="Saved Table Views"
        description="Delete named filter presets and saved views created for tables under the selected connection(s)."
        countBadge={<CountBadge count={stats?.savedViewsCount ?? 0} label="views" />}
        checked={params.savedViews}
        onCheckedChange={(checked) => setParams({ savedViews: checked })}
      />
      <SwitchItem
        id="clean-comments"
        icon={MessageSquare}
        title="Record Comments & Notes"
        description="Remove all comments, annotations, and notes attached to rows in the selected connection(s)."
        countBadge={<CountBadge count={stats?.commentsCount ?? 0} label="comments" />}
        checked={params.comments}
        onCheckedChange={(checked) => setParams({ comments: checked })}
      />
      <SwitchItem
        id="clean-teams"
        icon={Users}
        title="Team Access Grants"
        description="Remove team access associations and explicit permissions assigned to the selected connection(s)."
        countBadge={<CountBadge count={stats?.teamGrantsCount ?? 0} label="teams" />}
        checked={params.teamGrants}
        onCheckedChange={(checked) => setParams({ teamGrants: checked })}
      />
    </div>
  );
}
