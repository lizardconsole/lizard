import type { AbortOptions, DashboardEvent } from "@/lib/types";
import { hashKey } from "@tanstack/react-query";
import { bus } from "@/lib/bus";

class DashboardBus {
  #topic(id: string): string {
    return hashKey(["dashboard", id]);
  }

  publish(id: string, event: DashboardEvent): void {
    bus.publish(this.#topic(id), event);
  }

  of(id: string, options: AbortOptions): AsyncGenerator<DashboardEvent> {
    return bus.listen<DashboardEvent>([this.#topic(id)], options);
  }
}

export const dashboardBus = new DashboardBus();
