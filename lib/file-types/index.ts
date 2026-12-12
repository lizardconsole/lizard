import type { FileType, MatchedFileType } from "./types";
import { FILE_TYPES } from "./list";

export type { FileQueryOptions, FileReader, FileType, MatchedFileType } from "./types";
export { FILE_TYPES } from "./list";

export const COMPRESSION_EXTENSIONS = ["gz", "zst"] as const;

type UploadFileType = Extract<(typeof FILE_TYPES)[number], { mime: string }>;

export type UploadFileExtension = UploadFileType["extensions"][number];

function lastExtension(filename: string): string | null {
  const dot = filename.lastIndexOf(".");
  if (dot < 0 || dot < filename.lastIndexOf("/")) return null;
  return filename.slice(dot + 1).toLowerCase() || null;
}

function isCompression(ext: string | null): boolean {
  return ext !== null && (COMPRESSION_EXTENSIONS as readonly string[]).includes(ext);
}

export function stripCompression(filename: string): string {
  const ext = lastExtension(filename);
  return ext && isCompression(ext) ? filename.slice(0, -(ext.length + 1)) : filename;
}

export function fileStem(filename: string): string {
  const base = stripCompression(filename);
  const ext = lastExtension(base);
  return ext ? base.slice(0, -(ext.length + 1)) : base;
}

const FILE_TYPE_BY_EXTENSION: ReadonlyMap<string, FileType> = new Map(
  FILE_TYPES.flatMap((type: FileType) => type.extensions.map((ext) => [ext, type] as const)),
);

export function fileTypeOf(path: string): MatchedFileType | null {
  const base = stripCompression(path);
  const compressed = base !== path;
  const extension = lastExtension(base);
  if (!extension) return null;
  const type = FILE_TYPE_BY_EXTENSION.get(extension);
  if (!type || (compressed && !type.compressible)) return null;
  return { type, extension, compressed };
}

export function fileTypeLabels(filter: (type: FileType) => boolean): string {
  const labels = FILE_TYPES.filter((type: FileType) => filter(type)).map((type) => type.label);
  return labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}` : (labels[0] ?? "");
}

export const STORAGE_FILE_EXTENSIONS: string[] = FILE_TYPES.flatMap((type: FileType) => [
  ...type.extensions,
  ...(type.compressible ? type.extensions.flatMap((ext) => COMPRESSION_EXTENSIONS.map((c) => `${ext}.${c}`)) : []),
]).map((ext) => `.${ext}`);
