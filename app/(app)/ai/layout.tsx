import type { ChildrenProps } from "@/lib/types";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import { getUserPrefs } from "@/lib/metadata/prefs";
import { userPrefKey } from "@/lib/query-keys";
import { SCOPE_PREF_KEY } from "@/lib/ai/scope-pref-key";
import { AiConversationProvider } from "./ai-conversation-provider";

export default async function LLMLayout({ children }: ChildrenProps) {
  const user = await currentUser();
  const qc = new QueryClient();
  if (user) {
    const [scope = []] = await getUserPrefs<[string[]]>(user.id, [SCOPE_PREF_KEY]);
    qc.setQueryData(userPrefKey(SCOPE_PREF_KEY), scope);
  }
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <AiConversationProvider>{children}</AiConversationProvider>
    </HydrationBoundary>
  );
}
