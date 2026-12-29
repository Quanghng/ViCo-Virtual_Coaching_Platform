"use client";

import { RotateCw } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { useMediaPlayback } from "@/lib/hooks/useMediaPlayback";

export function MediaPlayer({ assetId, userId }: { assetId: string; userId: string }) {
  const { videoRef, loading, error, retry } = useMediaPlayback(assetId, userId);

  return (
    <div className="mt-4">
      <video ref={videoRef} aria-label="Submission clip" controls playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" />
      {loading && <p role="status" className="mt-2 text-sm">Loading clip...</p>}
      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Message tone="error" className="text-sm">{error}</Message>
          <Button onClick={retry}><RotateCw size={16} aria-hidden="true" />Retry playback</Button>
        </div>
      )}
    </div>
  );
}