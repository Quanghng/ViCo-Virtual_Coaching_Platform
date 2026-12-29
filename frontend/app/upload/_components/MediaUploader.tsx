"use client";

import { Upload } from "lucide-react";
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
  idle: "",
  requesting: "Getting ready to upload…",
  uploading: "Uploading. Keep this page open.",
  uploaded: "Upload complete. The clip will now be prepared for playback.",
  error: "Upload failed",
};

const STATUS_LABEL: Record<MediaAssetStatus, string> = {
  PENDING: "Checking the upload…",
  UPLOADED: "Upload complete. Waiting to be prepared.",
  TRANSCODING: "Preparing the clip for playback…",
  READY: "Ready to play",
  FAILED: "Processing failed",
};

const FAILURE_LABEL: Record<MediaFailureReason, string> = {
  DURATION_EXCEEDED: "Clip is longer than the 60-second limit.",
  SOURCE_NOT_FOUND: "The uploaded file could not be found.",
  INVALID_KEY: "The upload could not be matched to your account.",
  PROBE_FAILED: "The file could not be read as a video.",
  UNSUPPORTED_CODEC: "This video format is not supported.",
  TRANSCODE_FAILED: "The clip could not be prepared for playback.",
  ARTIFACT_UPLOAD_FAILED: "The prepared clip could not be saved.",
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
  const [notVideo, setNotVideo] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { upload, cancel, reset, phase, progress, assetId, error, isUploading } =
    useMediaUpload(submissionId);
  // Opened on mount so no status event is missed while the bytes are in flight.
  const { connected } = useRealtimeEvents(!submissionId);
  const status = useMediaStatus(assetId);
  const reserved = !!submissionId && (disabled || !!assetId);

  function handleSelect(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.files?.[0] ?? null;
    // `accept` filters the file picker, but not every browser applies it to a dropped file.
    const accepted = !next || next.type.startsWith("video/");
    setNotVideo(!accepted);
    setFile(accepted ? next : null);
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

  if (submissionId && disabled && (phase === "uploaded" || (!file && phase === "idle"))) {
    // The submission itself only says that it failed; the reason arrives over the live stream.
    return status?.status === "FAILED" && status.failure_reason
      ? <Message tone="error">{FAILURE_LABEL[status.failure_reason]}</Message>
      : null;
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 card">
      {/* The native input covers the whole area, so clicking and dropping both work without extra code. */}
      <div className={`relative rounded-xl border-2 border-dashed border-control bg-background px-4 py-8 text-center transition-colors has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${isUploading || disabled || reserved ? "opacity-50" : "hover:border-accent"}`}>
        <Upload size={28} aria-hidden="true" className="mx-auto text-accent" />
        <label htmlFor="clip" className="mt-3 block text-lg font-semibold">
          Movement clip
        </label>
        <p id="clip-help" className="mt-1 text-sm wrap-break-word text-muted">
          {file ? `${file.name} · ${formatBytes(file.size)}` : "Choose a video or drop it here, up to 60 seconds. On a phone you can also record one now."}
        </p>
        <input
          id="clip"
          ref={inputRef}
          type="file"
          accept="video/*"
          aria-describedby="clip-help"
          onChange={handleSelect}
          disabled={isUploading || disabled || reserved}
          className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
        />
      </div>
      {notVideo && <Message tone="error" className="text-sm">That file is not a video. Choose a video file.</Message>}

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

      {error && !(submissionId && reserved) && (
        <Message tone="error" className="text-sm">
          {submissionId ? submissionErrorMessage(error) : rateLimitMessage(error) ?? (error.message || "Something went wrong during upload.")}
        </Message>
      )}

      {submissionId && reserved && phase === "error" && <Message tone="error" className="text-sm">The upload was interrupted. This submission&apos;s upload slot is already reserved, so create a new submission to send the clip.</Message>}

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
