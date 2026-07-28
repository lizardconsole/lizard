import { AiTab } from "@/app/explore/ai/ai-tab";

export default async function ExploreAiSavedPage({ params }: { params: Promise<{ savedQueryId: string }> }) {
  const { savedQueryId } = await params;
  return <AiTab savedQueryId={savedQueryId} />;
}
