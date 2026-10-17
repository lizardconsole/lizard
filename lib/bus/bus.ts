import { createGlobal } from "@/lib/global";
import { RedisEventTarget } from "./redis-event-target";

export const bus = createGlobal("lizard.bus", () => new RedisEventTarget());


