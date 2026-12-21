"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { MediaAssetStatus, MediaFailureReason } from "@/lib/api/types";
import { useMediaStatus } from "@/lib/hooks/useMediaStatus";
import { useMediaUpload } from "@/lib/hooks/useMediaUpload";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";

const PHASE_LABEL: Record<string, string> = {
  idle: "Select a clip to upload",
  requesting: "Requesting upload URL…",
  uploading: "Uploading to storage…",
  uploaded: "Upload complete — waiting for processing",
  error: "Upload failed",
};

const STATUS_LABEL: Record<MediaAssetStatus, string> = {
  PENDING: "Waiting for storage confirmation…",
  UPLOADED: "Upload confirmed — queued for processing",
  TRANSCODING: "Transcoding to HLS…",
  READY: "Ready to play",
  FAILED: "Processing failed",
};

const FAILURE_LABEL: Record<MediaFailureReason, string> = {
  DURATION_EXCEEDED: "Clip is longer than the 60-second limit.",
  SOURCE_NOT_FOUND: "The uploaded file could not be found in storage.",
  INVALID_KEY: "The upload could not be matched to your account.",
  PROBE_FAILED: "The file could not be read as a video.",
  UNSUPPORTED_CODEC: "This video format is not supported.",
  TRANSCODE_FAILED: "Transcoding failed.",
  ARTIFACT_UPLOAD_FAILED: "Processed files could not be stored.",
  RETRIES_EXHAUSTED: "Processing failed after several attempts.",
  PROCESSING_TIMEOUT: "Processing took too long and was stopped.",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MediaUploader({ submissionId, disabled = false }: { submissionId?: string; disabled?: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { upload, cancel, reset, phase, progress, assetId, error, isUploading } =
    useMediaUpload(submissionId);
  // Opened on mount so no status event is missed while the bytes are in flight.
  const { connected } = useRealtimeEvents(!submissionId);
  const status = useMediaStatus(assetId);
  const reserved = !!submissionId && (disabled || !!assetId);

  function handleSelect(e: ChangeEvent<HTMLInputElement>) {
    setFile(e.target.files?.[0] ?? null);
    reset();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file || disabled || reserved || isUploading) return;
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

  if (submissionId && disabled && (phase === "uploaded" || (!file && phase === "idle"))) return null;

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
          disabled={isUploading || disabled || reserved}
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
          {submissionId ? submissionErrorMessage(error) : rateLimitMessage(error) ?? (error.message || "Something went wrong during upload.")}
        </p>
      )}

      {submissionId && reserved && phase === "error" && <p role="alert" className="text-sm text-red-600">Upload interrupted. The upload slot is reserved for this submission.</p>}

      {assetId && !submissionId && (
        <div className="space-y-1 rounded border p-3" role="status" aria-live="polite">
          <p className="text-sm font-medium">
            {status ? STATUS_LABEL[status.status] : "Waiting for processing…"}
          </p>
          {status?.status === "FAILED" && status.failure_reason && (
            <p className="text-sm text-red-600">
              {FAILURE_LABEL[status.failure_reason]}
            </p>
          )}
          {status?.status === "READY" && (
            <div className="space-y-1 text-xs break-all text-gray-600">
              {status.duration_seconds !== null && (
                <p>Duration: {status.duration_seconds.toFixed(1)}s</p>
              )}
            </div>
          )}
          <p className="text-xs break-all text-gray-500">
            Asset ID: {assetId} · live updates {connected ? "on" : "reconnecting…"}
          </p>
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!file || isUploading || phase === "uploaded" || disabled || reserved}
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
        {!reserved && (phase === "uploaded" || phase === "error") && (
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
