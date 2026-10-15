import { createDisk, type Disk, type DiskDriver, type DiskPlugin } from "@minimajs/disk";
import { createFsDriver } from "@minimajs/disk/adapters";
import { atomicWrite } from "@minimajs/disk/plugins";
import { createS3Driver } from "@minimajs/aws-s3";
import { createGlobal } from "@/lib/global";
import { readStorageConfig, type StorageConfig } from "./config";

export { parseStorageUrl, readStorageConfig, type StorageConfig } from "./config";

function createDriver(config: StorageConfig): DiskDriver {
  if (config.kind === "file") return createFsDriver({ root: config.root });
  return createS3Driver({
    bucket: config.bucket,
    ...(config.prefix ? { prefix: config.prefix } : {}),
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
}

export function createStorageDisk(...plugins: DiskPlugin[]): Disk {
  const config = readStorageConfig();
  const driverPlugins = config.kind === "file" ? [atomicWrite()] : [];
  return createDisk({ driver: createDriver(config) }, ...plugins, ...driverPlugins);
}

export function storageDisk(): Disk {
  return createGlobal("storage-disk", function create() {
    return createStorageDisk();
  });
}
