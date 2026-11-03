import type { ExploreView } from "@/lib/types";

export interface ViewFilters {
  q: string;
  connection: string;
  tags: string[];
}

export function filterViews(views: ExploreView[], { q, connection, tags }: ViewFilters): ExploreView[] {
  const term = q.trim().toLowerCase();
  const wanted = tags.map((t) => t.toLowerCase());
  return views.filter((view) => {
    if (term && !view.name.toLowerCase().includes(term)) return false;
    if (connection && !view.spec.query.connections.includes(connection)) return false;
    const own = view.tags.map((t) => t.toLowerCase());
    return wanted.every((t) => own.includes(t));
  });
}

export function viewConnections(views: ExploreView[]): string[] {
  return [...new Set(views.flatMap((v) => v.spec.query.connections))].sort();
}

export function viewTags(views: ExploreView[]): string[] {
  return [...new Set(views.flatMap((v) => v.tags))].sort((a, b) => a.localeCompare(b));
}
