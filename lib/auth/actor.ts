import type { User } from "@/lib/auth/store";

export interface AppActor {
  id: string;
  appId: string;
}

export type Actor = string | AppActor;

export function actorOf(user: Pick<User, "id" | "app">): Actor {
  return user.app ? { id: user.id, appId: user.app.id } : user.id;
}
