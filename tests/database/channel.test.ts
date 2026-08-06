import { describe, it, expect } from "vitest";
import { Channel } from "@/lib/channel";

async function drain<T>(channel: Channel<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const v of channel) out.push(v);
  return out;
}

describe("Channel", () => {
  it("delivers values pushed before anyone reads", async () => {
    const channel = new Channel<number>();
    channel.push(1);
    channel.push(2);
    channel.end();
    expect(await drain(channel)).toEqual([1, 2]);
  });

  it("delivers values pushed while the reader is parked", async () => {
    const channel = new Channel<string>();
    const read = drain(channel);
    // Each push lands on a separate tick, so the reader parks and is woken
    // again between them — the case a stale wake callback would break.
    for (const v of ["a", "b", "c"]) {
      await Promise.resolve();
      channel.push(v);
    }
    channel.end();
    expect(await read).toEqual(["a", "b", "c"]);
  });

  it("ends an already-parked reader", async () => {
    const channel = new Channel<number>();
    const read = drain(channel);
    await Promise.resolve();
    channel.end();
    expect(await read).toEqual([]);
  });

  it("drains everything queued before end()", async () => {
    const channel = new Channel<number>();
    const read = drain(channel);
    await Promise.resolve();
    channel.push(1);
    channel.push(2);
    channel.end();
    expect(await read).toEqual([1, 2]);
  });
});
