import { SqlTab } from "@/app/explore/sql/sql-tab";

export default async function ExploreSqlSavedPage({ params }: { params: Promise<{ savedQueryId: string }> }) {
  const { savedQueryId } = await params;
  return <SqlTab savedQueryId={savedQueryId} />;
}
