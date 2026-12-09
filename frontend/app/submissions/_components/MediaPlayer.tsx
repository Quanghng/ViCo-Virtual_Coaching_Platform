"use client";

import { RotateCw } from "lucide-react";

import { useMediaPlayback } from "@/lib/hooks/useMediaPlayback";

export function MediaPlayer({ assetId, userId }: { assetId: string; userId: string }) {
  const { videoRef, loading, error, retry } = useMediaPlayback(assetId, userId);

  return (
    <div className="mt-4">
      <video ref={videoRef} aria-label="Submission clip" controls playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" />
      {loading && <p role="status" className="mt-2 text-sm">Loading clip...</p>}
      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-red-600">{error}</p>
          <button type="button" onClick={retry} className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm"><RotateCw size={16} aria-hidden="true" />Retry playback</button>
        </div>
      )}
    </div>
  );
}