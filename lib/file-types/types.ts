export type FileReader = "view" | "copy" | "attach";

export interface FileQueryOptions {
  headerRow: number;
  sheet?: string;
}

export interface FileType {
  id: string;
  label: string;
  extensions: readonly string[];
  reader: FileReader;
  mime?: string;
  duckdbExtension?: string;
  headerRow?: boolean;
  compressible?: boolean;
  glob?: boolean;
  sheets?: boolean;
  lockFolder?: boolean;
  query?(file: string, opts: FileQueryOptions): string;
}

export interface MatchedFileType {
  type: FileType;
  extension: string;
  compressed: boolean;
}
