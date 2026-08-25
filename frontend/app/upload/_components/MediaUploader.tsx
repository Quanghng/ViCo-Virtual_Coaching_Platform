"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { useMediaUpload } from "@/lib/hooks/useMediaUpload";

const PHASE_LABEL: Record<string, string> = {
  idle: "Select a clip to upload",
  requesting: "Requesting upload URL…",
  uploading: "Uploading to storage…",
  uploaded: "Upload complete — processing will begin shortly",
  error: "Upload failed",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaUploader() {
  const [file, setFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { upload, cancel, reset, phase, progress, assetId, error, isUploading } =
    useMediaUpload();

  function handleSelect(e: ChangeEvent<HTMLInputElement>) {
    setFile(e.target.files?.[0] ?? null);
    reset();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    try {
      await upload(file);
    } catch {
      // Surfaced through `error` below.
    }
  }

  function handleReset() {
    setFile(null);
    reset();
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 rounded border p-4">
      <div className="space-y-1">
        <label htmlFor="clip" className="block text-sm font-medium">
          Movement clip
        </label>
        <input
          id="clip"
          ref={inputRef}
          type="file"
          accept="video/*"
          onChange={handleSelect}
          disabled={isUploading}
          className="block w-full text-sm file:mr-3 file:rounded file:border-0 file:bg-black file:px-3 file:py-2 file:text-white disabled:opacity-50"
        />
        {file && (
          <p className="text-sm text-gray-600">
            {file.name} · {formatBytes(file.size)}
          </p>
        )}
      </div>

      <div
        className="space-y-1"
        role="status"
        aria-live="polite"
        aria-busy={isUploading}
      >
        <p className="text-sm">{PHASE_LABEL[phase]}</p>
        {(isUploading || phase === "uploaded") && (
          <div
            role="progressbar"
            aria-valuenow={progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Upload progress"
            className="h-2 w-full overflow-hidden rounded bg-gray-200"
          >
            <div
              className="h-full bg-black transition-[width] duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
        {(isUploading || phase === "uploaded") && (
          <p className="text-xs text-gray-600">{progress}%</p>
        )}
      </div>

      {error && (
        <p className="text-sm text-red-600">
          {error.message || "Something went wrong during upload."}
        </p>
      )}

      {assetId && phase === "uploaded" && (
        <p className="text-xs break-all text-gray-600">Asset ID: {assetId}</p>
      )}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!file || isUploading || phase === "uploaded"}
          className="rounded bg-black px-4 py-2 text-white disabled:opacity-50"
        >
          {isUploading ? "Uploading…" : "Upload"}
        </button>
        {isUploading && (
          <button
            type="button"
            onClick={cancel}
            className="rounded border px-4 py-2"
          >
            Cancel
          </button>
        )}
        {(phase === "uploaded" || phase === "error") && (
          <button
            type="button"
            onClick={handleReset}
            className="rounded border px-4 py-2"
          >
            Upload another
          </button>
        )}
      </div>
    </form>
  );
}
