"use client";

import { ChatLog } from "../chat-log";
import { useAiConversationContext } from "../ai-conversation-provider";

export default function Page() {
  const { turns, rerun, updateTurnPlan, stop } = useAiConversationContext();
  return <ChatLog turns={turns} rerun={rerun} updateTurnPlan={updateTurnPlan} onStop={stop} />;
}
