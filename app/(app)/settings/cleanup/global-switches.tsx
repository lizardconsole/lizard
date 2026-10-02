import { Bookmark, MessageSquare, Pin, Sliders, Tag } from "lucide-react";
import type { CleanupStats } from "@/lib/metadata/store";
import type { CleanupParams, SetCleanupParams } from "./cleanup-params";
import { CountBadge, SwitchItem } from "./switch-item";

interface GlobalSwitchesProps {
  params: CleanupParams;
  setParams: SetCleanupParams;
  stats: CleanupStats | undefined;
}

export function GlobalSwitches({ params, setParams, stats }: GlobalSwitchesProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <SwitchItem
        id="global-prefs"
        icon={Sliders}
        title="User Preferences & View Settings"
        description="Reset personal console preferences, query history, saved table column visibilities, and custom grid sort states."
        countBadge={
          <CountBadge
            count={
              (stats?.userPrefsCount ?? 0) +
              (stats?.userConnPrefsCount ?? 0) +
              (stats?.userTablePrefsCount ?? 0) +
              (stats?.userColumnPrefsCount ?? 0)
            }
            label="entries"
          />
        }
        checked={params.userPrefs}
        onCheckedChange={(checked) => setParams({ userPrefs: checked })}
      />
      <SwitchItem
        id="global-pins"
        icon={Pin}
        title="Pinned Dashboards"
        description="Clear dashboard bookmarks and pins from the dashboard list."
        countBadge={<CountBadge count={stats?.dashboardPinsCount ?? 0} label="pinned" />}
        checked={params.dashboardPins}
        onCheckedChange={(checked) => setParams({ dashboardPins: checked })}
      />
      <SwitchItem
        id="global-savedviews"
        icon={Bookmark}
        title="Saved Table Views"
        description="Delete all saved table views and filter presets across the workspace."
        countBadge={<CountBadge count={stats?.savedViewsCount ?? 0} label="views" />}
        checked={params.savedViews}
        onCheckedChange={(checked) => setParams({ savedViews: checked })}
      />
      <SwitchItem
        id="global-comments"
        icon={MessageSquare}
        title="Record Comments & Annotations"
        description="Delete all user record annotations and comment threads across all tables."
        countBadge={<CountBadge count={stats?.commentsCount ?? 0} label="comments" />}
        checked={params.comments}
        onCheckedChange={(checked) => setParams({ comments: checked })}
      />
      <SwitchItem
        id="global-tags"
        icon={Tag}
        title="Prune Orphan Tags"
        description="Remove unused tags from the database that are no longer assigned to any connection, dashboard, or team."
        countBadge={<CountBadge count={stats?.orphanTagsCount ?? 0} label="orphan tags" />}
        checked={params.orphanTags}
        onCheckedChange={(checked) => setParams({ orphanTags: checked })}
      />
    </div>
  );
}
