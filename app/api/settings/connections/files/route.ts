import { z } from "zod";
import { partition } from "@minimajs/disk/plugins";
import { handler, createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { CrudError } from "@/lib/errors";
import { createGlobal } from "@/lib/global";
import { createStorageDisk } from "@/lib/storage";
import { v7 } from "@/lib/uuid";
import {
  CONNECTION_FILE_TYPES,
  UNSUPPORTED_FILE_MESSAGE,
  connectionFileExtension,
  type UploadedConnectionFile,
} from "@/lib/connection-files";
import { assertStorageKeyShape, deleteStoredFileIfUnused } from "../file-connection";

const uploadQuery = createSearchParams({
  filename: z.string().trim().min(1).max(255),
});

function connectionFilesDisk() {
  return createGlobal("connection-files-disk", function create() {
    return createStorageDisk(partition((name) => connectionFileExtension(name)!));
  });
}

export const POST = handler.schema(uploadQuery, async function POST(req, { filename }): Promise<UploadedConnectionFile> {
  await permission.admin();
  const extension = connectionFileExtension(filename);
  if (!extension) throw new CrudError(UNSUPPORTED_FILE_MESSAGE);
  if (!req.body) throw new CrudError("Missing file");

  const disk = connectionFilesDisk();
  const stored = await disk.put(`${v7()}.${extension}`, req.body, {
    type: CONNECTION_FILE_TYPES[extension],
    metadata: { originalName: filename },
  });
  if (stored.size === 0) {
    await disk.delete(stored);
    throw new CrudError("File is empty");
  }
  return { key: `${extension}/${stored.name}`, href: stored.href, filename, extension, size: stored.size };
});

const discardQuery = createSearchParams({
  key: z.string().min(1),
});

export const DELETE = handler.schema(discardQuery, async function DELETE(_req, { key }) {
  await permission.admin();
  assertStorageKeyShape(key);
  await deleteStoredFileIfUnused(key);
  return { discarded: true };
});
