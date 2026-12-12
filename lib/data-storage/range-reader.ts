import { open } from "node:fs/promises";
import { GetObjectCommand, HeadObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { BlobServiceClient, type BlobClient } from "@azure/storage-blob";
import type { AbortOptions, DataStorage } from "@/lib/types";

export interface RangeReader extends AsyncDisposable {
  size: number;
  version: string;
  read(offset: number, length: number): Promise<Uint8Array>;
}

interface ObjectRef {
  bucket: string;
  key: string;
}

const GCS_ENDPOINT = "https://storage.googleapis.com";
const DEFAULT_REGION = "us-east-1";

export async function openFileRange(path: string): Promise<RangeReader> {
  const handle = await open(path, "r");
  try {
    const { size, mtimeMs } = await handle.stat();
    return {
      size,
      version: `${size}:${mtimeMs}`,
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

export class StorageFileNotFoundError extends Error {
  constructor(url: string) {
    super(`File not found: ${url}`);
    this.name = "StorageFileNotFoundError";
  }
}

interface ErrorDetails {
  code?: unknown;
  name?: unknown;
  statusCode?: unknown;
  $metadata?: { httpStatusCode?: unknown };
}

function isNotFound(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const details = e as ErrorDetails;
  if (details.code === "ENOENT" || details.name === "NotFound" || details.name === "NoSuchKey") return true;
  return details.statusCode === 404 || details.$metadata?.httpStatusCode === 404;
}

function objectRef(url: string): ObjectRef {
  const rest = url.slice(url.indexOf("://") + 3);
  const slash = rest.indexOf("/");
  if (slash <= 0) throw new Error(`Not a file URL: ${url}`);
  return { bucket: rest.slice(0, slash).split("@")[0]!, key: rest.slice(slash + 1) };
}

function azureRef(url: string): ObjectRef {
  const ref = objectRef(url);
  if (!ref.bucket.includes(".")) return ref;
  const slash = ref.key.indexOf("/");
  if (slash <= 0) throw new Error(`Not a file URL: ${url}`);
  return { bucket: ref.key.slice(0, slash), key: ref.key.slice(slash + 1) };
}

function endpointUrl(storage: DataStorage): string | undefined {
  if (storage.provider === "gcs") return GCS_ENDPOINT;
  const { endpoint, useSsl } = storage.options;
  if (!endpoint) return undefined;
  if (endpoint.startsWith("http://") || endpoint.startsWith("https://")) return endpoint;
  return `${useSsl === false ? "http" : "https"}://${endpoint}`;
}

function s3Client(storage: DataStorage): S3Client {
  const { options, secret } = storage;
  const endpoint = endpointUrl(storage);
  const config: S3ClientConfig = {
    region: options.region || (storage.provider === "gcs" ? "auto" : DEFAULT_REGION),
    forcePathStyle: storage.provider === "gcs" || options.urlStyle === "path",
    followRegionRedirects: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  };
  if (endpoint) config.endpoint = endpoint;
  if (secret.keyId && secret.secret) {
    config.credentials = { accessKeyId: secret.keyId, secretAccessKey: secret.secret };
  } else {
    config.credentials = { accessKeyId: "", secretAccessKey: "" };
    config.signer = { sign: async (request) => request };
  }
  return new S3Client(config);
}

async function openS3Range(storage: DataStorage, url: string, { signal }: AbortOptions): Promise<RangeReader> {
  const client = s3Client(storage);
  const { bucket, key } = objectRef(url);
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal });
    const size = head.ContentLength ?? 0;
    return {
      size,
      version: `${size}:${head.LastModified?.toISOString() ?? ""}:${head.ETag ?? ""}`,
      async read(offset, length) {
        const range = `bytes=${offset}-${offset + length - 1}`;
        const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key, Range: range }), { abortSignal: signal });
        if (!object.Body) return new Uint8Array();
        return object.Body.transformToByteArray();
      },
      async [Symbol.asyncDispose]() {
        client.destroy();
      },
    };
  } catch (e) {
    client.destroy();
    throw e;
  }
}

function azureBlob(storage: DataStorage, url: string): BlobClient {
  const connectionString = storage.secret.connectionString;
  if (!connectionString) throw new Error(`Storage "${storage.name}" has no connection string`);
  const { bucket, key } = azureRef(url);
  return BlobServiceClient.fromConnectionString(connectionString).getContainerClient(bucket).getBlobClient(key);
}

async function openAzureRange(storage: DataStorage, url: string, { signal }: AbortOptions): Promise<RangeReader> {
  const blob = azureBlob(storage, url);
  const properties = await blob.getProperties({ abortSignal: signal });
  const size = properties.contentLength ?? 0;
  return {
    size,
    version: `${size}:${properties.lastModified?.toISOString() ?? ""}:${properties.etag ?? ""}`,
    async read(offset, length) {
      const buffer = await blob.downloadToBuffer(offset, length, { abortSignal: signal });
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    },
    async [Symbol.asyncDispose]() {},
  };
}

function openProviderRange(storage: DataStorage, url: string, opts: AbortOptions): Promise<RangeReader> {
  switch (storage.provider) {
    case "local":
      return openFileRange(url);
    case "s3":
    case "gcs":
      return openS3Range(storage, url, opts);
    case "azure":
      return openAzureRange(storage, url, opts);
  }
}

export async function openStorageRange(storage: DataStorage, url: string, opts: AbortOptions): Promise<RangeReader> {
  try {
    return await openProviderRange(storage, url, opts);
  } catch (e) {
    if (isNotFound(e)) throw new StorageFileNotFoundError(url);
    throw e;
  }
}
