import type { ChildrenProps } from "@/lib/types";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import { getUserPref } from "@/lib/metadata/store";
import { userPrefKey } from "@/lib/query-keys";
import { SCOPE_PREF_KEY } from "@/lib/scope-pref-keys";
import { AiConversationProvider } from "./ai-conversation-provider";

export default async function AiLayout({ children }: ChildrenProps) {
  const user = await currentUser();
  const qc = new QueryClient();
  if (user) {
    qc.setQueryData(userPrefKey(SCOPE_PREF_KEY), ((await getUserPref(user.id, SCOPE_PREF_KEY)) as string[] | null) ?? []);
  }
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <AiConversationProvider>{children}</AiConversationProvider>
    </HydrationBoundary>
  );
}
