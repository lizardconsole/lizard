import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const METADATA_PATH = process.env.LIZARD_METADATA_PATH;

export interface WorkingDirOptions {
  create?: boolean;
}

export function workingDir(path = "", options: WorkingDirOptions = {}): string {
  const root = METADATA_PATH ? dirname(METADATA_PATH) : join(process.cwd(), "data");
  const dir = join(/*turbopackIgnore: true*/ root, path);
  if (options.create) mkdirSync(dir, { recursive: true });
  return dir;
}

export function metadataPath(): string {
  return METADATA_PATH || join(/*turbopackIgnore: true*/ workingDir(), "lizard.sqlite");
}

export function exportFilePath(jobId: string, format: string): string {
  return join(/*turbopackIgnore: true*/ workingDir("exports", { create: true }), `${jobId}.${format}`);
}
