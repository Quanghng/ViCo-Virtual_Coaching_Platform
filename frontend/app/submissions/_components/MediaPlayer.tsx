"use client";

import { useImperativeHandle, useState, type ReactNode, type Ref } from "react";
import { RotateCw } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { useMediaPlayback } from "@/lib/hooks/useMediaPlayback";

// The same steps as the browsers' own speed menus, so both always show the same value.
const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** `ref` gives the parent the video element, for the timeline and the notes. `children` go right under the video. */
export function MediaPlayer({ assetId, userId, ref, children }: { assetId: string; userId: string; ref?: Ref<HTMLVideoElement>; children?: ReactNode }) {
  const { videoRef, loading, error, retry } = useMediaPlayback(assetId, userId);
  const [speed, setSpeed] = useState(1);
  useImperativeHandle(ref, () => videoRef.current!, [videoRef]);

  function changeSpeed(value: number) {
    const video = videoRef.current!;
    // Reloading the video resets the speed to the default one, so set both.
    video.defaultPlaybackRate = value;
    video.playbackRate = value;
    setSpeed(value);
  }

  return (
    <div>
      <div className="relative -mx-4 sm:mx-0">
        <video ref={videoRef} aria-label="Submission clip" controls playsInline preload="metadata" onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)} className="aspect-video w-full bg-black object-contain sm:rounded-xl" />
        {loading && <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-white">Loading clip...</p>}
      </div>
      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Message tone="error" className="text-sm">{error}</Message>
          <Button onClick={retry}><RotateCw size={16} aria-hidden="true" />Retry playback</Button>
        </div>
      )}
      {children}
      <div className="mt-3 flex items-center gap-3">
        <label htmlFor="playback-speed" className="text-sm">Speed</label>
        <select id="playback-speed" value={speed} onChange={(event) => changeSpeed(Number(event.target.value))} className="field">
          {speeds.map((value) => <option key={value} value={value}>{value === 1 ? "Normal" : `${value}x`}</option>)}
        </select>
      </div>
    </div>
  );
}
