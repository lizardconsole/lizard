import type { AbortOptions, LiveCommentEvent, LiveRowEvent, TableEvent } from "@/lib/types";
import { hashKey } from "@tanstack/react-query";
import { bus } from "@/lib/bus";
import { invalidateDistinctValues } from "@/lib/data/distinct-values-cache";

export interface TableTopic {
  connectionId: string;
  schema: string | null;
  table: string;
}

export interface RecordTopic extends TableTopic {
  pkKey: string;
}

export interface TableListenOptions extends AbortOptions {
  pkKey?: string | undefined;
}

class TableBus {
  #rows({ connectionId, schema, table }: TableTopic): string {
    return hashKey(["row", connectionId, schema, table]);
  }

  #comments({ connectionId, schema, table, pkKey }: RecordTopic): string {
    return hashKey(["comment", connectionId, schema, table, pkKey]);
  }

  publishRow(topic: TableTopic, event: LiveRowEvent): void {
    invalidateDistinctValues(topic.connectionId, topic.table);
    bus.publish(this.#rows(topic), event);
  }

  publishComment(topic: RecordTopic, event: LiveCommentEvent): void {
    bus.publish(this.#comments(topic), event);
  }

  of(topic: TableTopic, { pkKey, signal }: TableListenOptions): AsyncGenerator<TableEvent> {
    const topics = [this.#rows(topic)];
    if (pkKey !== undefined) topics.push(this.#comments({ ...topic, pkKey }));
    return bus.listen<TableEvent>(topics, { signal });
  }
}

export const tableBus = new TableBus();
