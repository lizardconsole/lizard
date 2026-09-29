import type { Metadata } from "next";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { listConnectionTags } from "@/lib/metadata/store";
import { CONNECTION_TAGS_QUERY_KEY } from "@/lib/query-keys";
import { HomeContent } from "./home-content";

export const metadata: Metadata = { title: "Home" };

export default async function HomePage() {
  const qc = new QueryClient();
  qc.setQueryData(CONNECTION_TAGS_QUERY_KEY, await listConnectionTags());
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <HomeContent />
    </HydrationBoundary>
  );
}
