import { open, type FileHandle } from "node:fs/promises";

export interface RangeReader extends AsyncDisposable {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export class FileRangeReader implements RangeReader {
  readonly size: number;
  readonly #handle: FileHandle;

  private constructor(handle: FileHandle, size: number) {
    this.#handle = handle;
    this.size = size;
  }

  static async open(path: string): Promise<FileRangeReader> {
    const handle = await open(path, "r");
    try {
      const { size } = await handle.stat();
      return new FileRangeReader(handle, size);
    } catch (e) {
      await handle.close();
      throw e;
    }
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    const buffer = new Uint8Array(length);
    const { bytesRead } = await this.#handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.#handle.close();
  }
}
