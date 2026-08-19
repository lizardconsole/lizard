import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import { getUserPref } from "@/lib/metadata/store";
import { userPrefKey } from "@/lib/query-keys";
import { SCOPE_PREF_KEY } from "./ai-pref-keys";
import { AiConversationProvider } from "./ai-conversation-provider";

// A layout, not the page, prefetches this: AiConversationProvider (which
// reads it) now lives here too, and a layout never remounts across
// navigation within its own segment the way a page can — see
// ai-conversation-provider.tsx's header comment for why that matters.
export default async function AiLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const qc = new QueryClient();
  if (user) {
    qc.setQueryData(userPrefKey(SCOPE_PREF_KEY), (getUserPref(user.id, SCOPE_PREF_KEY) as string[] | null) ?? []);
  }
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <AiConversationProvider>{children}</AiConversationProvider>
    </HydrationBoundary>
  );
}
