"use client";

import { useState } from "react";
import { useSignal } from "@/hooks/signal";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { UNSUPPORTED_FILE_MESSAGE, connectionFileExtension, type UploadedConnectionFile } from "@/lib/connection-files";

const UPLOAD_URL = "/api/settings/connections/files";

export interface ConnectionFileUploadOptions {
  extension: string | null;
  onUploaded(file: UploadedConnectionFile): void;
}

export function useConnectionFileUpload({ extension, onUploaded }: ConnectionFileUploadOptions) {
  const [uploaded, setUploaded] = useState<UploadedConnectionFile | null>(null);
  const [uploading, setUploading] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const uploadSignal = useSignal();

  async function upload(file: File) {
    setError(null);
    const fileExtension = connectionFileExtension(file.name);
    if (!fileExtension) {
      setError(UNSUPPORTED_FILE_MESSAGE);
      return;
    }
    if (extension && fileExtension !== extension) {
      setError(`Replace it with another .${extension} file`);
      return;
    }

    const signal = uploadSignal();
    setUploading(file);
    setProgress(0);
    try {
      for await (const update of request.post.progress<UploadedConnectionFile>(UPLOAD_URL, file, {
        params: { filename: file.name },
        headers: { "Content-Type": file.type || "application/octet-stream" },
        signal,
      })) {
        if (update.type === "upload" && update.total > 0) setProgress(update.loaded / update.total);
        if (update.type === "done") {
          setUploaded(update.body);
          onUploaded(update.body);
        }
      }
    } catch (e) {
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal.aborted) setUploading(null);
    }
  }

  function cancel() {
    uploadSignal.abort();
    setUploading(null);
  }

  function clear() {
    cancel();
    setUploaded(null);
    setError(null);
  }

  return { uploaded, uploading, progress, error, upload, cancel, clear };
}

export type ConnectionFileUpload = ReturnType<typeof useConnectionFileUpload>;
