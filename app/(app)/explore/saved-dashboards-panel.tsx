"use client";

import Link from "next/link";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Button } from "@/components/ui/button";
import { tagChipStyle } from "@/lib/data/tag-colors";

// Pinned dashboards shown in Explore's History drawer — a shortcut, not the
// library, so it stays short.
const SAVED_DASHBOARDS_IN_DRAWER = 8;

// Rendered inside Explore's shared History drawer (see explore/layout.tsx) as
// the "Saved dashboards" tab — reachable from the drawer regardless of which
// Explore tab is active. Pinned pages only, fetched pinned-filtered rather
// than filtered in the browser: the full searchable library lives at
// /dashboards and this is a shortcut to it.
export function SavedDashboardsPanel() {
  const { data } = useDashboards({ pinnedOnly: true, limit: SAVED_DASHBOARDS_IN_DRAWER });
  const pinned = data?.rows;

  return (
    <>
      {(pinned?.length ?? 0) === 0 && (
        <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
          Ask something here, then hit “Save as dashboard” — pin a dashboard to see it in this drawer.
        </p>
      )}
      {(pinned ?? []).map((page) => (
        <div key={page.id} className="panel px-3 py-2 mb-2">
          <Button
            variant="ghost"
            nativeButton={false}
            render={<Link href={`/dashboards/${page.id}`} />}
            className="text-left text-[13px] font-medium w-full justify-start"
          >
            {page.name}
          </Button>
          <div className="flex items-center gap-1 mt-1 flex-wrap">
            {page.tags.map((t) => (
              <span key={t} className="tag" style={{ ...tagChipStyle(t), fontSize: 10 }}>
                {t}
              </span>
            ))}
          </div>
        </div>
      ))}
      <Link href="/dashboards" className="block text-center text-[12.5px] py-2" style={{ color: "var(--primary)" }}>
        View all dashboards →
      </Link>
    </>
  );
}
