"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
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
    <form onSubmit={handleSubmit} className="space-y-4 card">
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
          className="block w-full text-sm file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-lg file:border-0 file:bg-accent file:px-4 file:font-semibold file:text-on-accent disabled:opacity-50"
        />
        {file && (
          <p className="text-sm text-muted">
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
            className="h-2 w-full overflow-hidden rounded-full bg-line"
          >
            <div
              className="h-full bg-accent transition-[width] duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        )}
        {(isUploading || phase === "uploaded") && (
          <p className="text-xs text-muted">{progress}%</p>
        )}
      </div>

      {error && (
        <p className="text-sm text-danger">
          {submissionId ? submissionErrorMessage(error) : rateLimitMessage(error) ?? (error.message || "Something went wrong during upload.")}
        </p>
      )}

      {submissionId && reserved && phase === "error" && <Message tone="error" className="text-sm">Upload interrupted. The upload slot is reserved for this submission.</Message>}

      {assetId && !submissionId && (
        <div className="space-y-1 rounded-lg border border-control p-3" role="status" aria-live="polite">
          <p className="text-sm font-medium">
            {status ? STATUS_LABEL[status.status] : "Waiting for processing…"}
          </p>
          {status?.status === "FAILED" && status.failure_reason && (
            <p className="text-sm text-danger">
              {FAILURE_LABEL[status.failure_reason]}
            </p>
          )}
          {status?.status === "READY" && (
            <div className="space-y-1 text-xs break-all text-muted">
              {status.duration_seconds !== null && (
                <p>Duration: {status.duration_seconds.toFixed(1)}s</p>
              )}
            </div>
          )}
          <p className="text-xs break-all text-muted">
            Asset ID: {assetId} · live updates {connected ? "on" : "reconnecting…"}
          </p>
        </div>
      )}

      <div className="flex gap-2">
        <Button variant="primary"
          type="submit"
          disabled={!file || isUploading || phase === "uploaded" || disabled || reserved}
        >
          {isUploading ? "Uploading…" : "Upload"}
        </Button>
        {isUploading && (
          <Button
            onClick={cancel}
          >
            Cancel
          </Button>
        )}
        {!reserved && (phase === "uploaded" || phase === "error") && (
          <Button
            onClick={handleReset}
          >
            Upload another
          </Button>
        )}
      </div>
    </form>
  );
}
