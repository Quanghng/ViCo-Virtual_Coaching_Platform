"use client";

import { useImperativeHandle, useState, type ReactNode, type Ref } from "react";
import { Pause, Play, RotateCw } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { useMediaPlayback } from "@/lib/hooks/useMediaPlayback";

// The same steps as the browsers' own speed menus, so both always show the same value.
const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

interface MediaPlayerProps {
  assetId: string;
  userId: string;
  autoPlay?: boolean;
  /** The video element, for the timeline and the notes. */
  ref?: Ref<HTMLVideoElement>;
  /** An empty place next to the speed menu, for the buttons of the review. */
  actionsRef?: Ref<HTMLDivElement>;
  /** Hides everything that moves the clip, while someone draws on the frame. */
  locked?: boolean;
  /** Goes right under the video. */
  children?: ReactNode;
}

export function MediaPlayer({ assetId, userId, autoPlay, ref, actionsRef, locked = false, children }: MediaPlayerProps) {
  const { videoRef, loading, error, retry } = useMediaPlayback(assetId, userId);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  useImperativeHandle(ref, () => videoRef.current!, [videoRef]);

  function changeSpeed(value: number) {
    const video = videoRef.current!;
    // Reloading the video resets the speed to the default one, so set both.
    video.defaultPlaybackRate = value;
    video.playbackRate = value;
    setSpeed(value);
  }

  function togglePlay() {
    const video = videoRef.current!;
    // play() rejects when a pause or a failed load interrupts it; the error message covers failures.
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }

  function skip(seconds: number) {
    videoRef.current!.currentTime += seconds; // the browser keeps it inside the clip
  }

  return (
    <div>
      <div className="relative -mx-4 sm:mx-0">
        <video ref={videoRef} aria-label="Submission clip" controls={!locked} autoPlay={autoPlay} playsInline preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onRateChange={(event) => setSpeed(event.currentTarget.playbackRate)} className="aspect-video w-full bg-black object-contain sm:rounded-xl" />
        {loading && <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center text-white">Loading clip...</p>}
      </div>
      {error && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Message tone="error" className="text-sm">{error}</Message>
          <Button onClick={retry}><RotateCw size={16} aria-hidden="true" />Retry playback</Button>
        </div>
      )}
      <div hidden={locked}>
        {children}
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <div className="grid min-w-0 flex-4 grid-cols-[1fr_1fr_1fr_auto] gap-2">
            <Button variant="icon" className="w-auto!" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={togglePlay}>{playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}<span className="hidden lg:inline">{playing ? "Pause" : "Play"}</span></Button>
            <Button variant="icon" aria-label="Back 5 seconds" title="Back 5 seconds" className="w-auto! text-sm tabular-nums" onClick={() => skip(-5)}>-5s</Button>
            <Button variant="icon" aria-label="Forward 5 seconds" title="Forward 5 seconds" className="w-auto! text-sm tabular-nums" onClick={() => skip(5)}>+5s</Button>
            <select aria-label="Speed" title="Speed" value={speed} onChange={(event) => changeSpeed(Number(event.target.value))} className="field">
              {speeds.map((value) => <option key={value} value={value}>{value === 1 ? "Normal" : `${value}x`}</option>)}
            </select>
          </div>
          <div ref={actionsRef} className="grid shrink-0 grow grid-cols-2 gap-2 empty:hidden" />
        </div>
      </div>
    </div>
  );
}
