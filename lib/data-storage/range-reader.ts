import { open } from "node:fs/promises";

export interface RangeReader extends AsyncDisposable {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export async function openFileRange(path: string): Promise<RangeReader> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    return {
      size,
      async read(offset, length) {
        const buffer = new Uint8Array(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        return buffer.subarray(0, bytesRead);
      },
      async [Symbol.asyncDispose]() {
        await handle.close();
      },
    };
  } catch (e) {
    await handle.close();
    throw e;
  }
}
