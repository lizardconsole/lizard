import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { listConnectionTags } from "@/lib/metadata/store";
import { CONNECTION_TAGS_QUERY_KEY } from "@/lib/query-keys";
import { HomeContent } from "./home-content";

// Only this page's own facet row needs the tag vocabulary — seeded here, not
// in the shared (app)/layout.tsx, so every other authenticated page isn't
// paying for a query it never renders. Without this, the connections grid
// (already seeded by the layout) painted instantly while the tag filter row
// above it popped in a beat later, once /api/connections/tags resolved.
export default async function HomePage() {
  const qc = new QueryClient();
  qc.setQueryData(CONNECTION_TAGS_QUERY_KEY, listConnectionTags());
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <HomeContent />
    </HydrationBoundary>
  );
}
