"use client";

import { useEffect, useRef, useState } from "react";

import { currentNoteTime, formatTime, seekTo, useVideoClock } from "@/app/submissions/_components/clipTime";

const LABEL_WIDTH = 64;
const ROW_HEIGHT = 44;
const RULER_HEIGHT = 28;

/** Pixel positions of the note labels. A label that would overlap moves down to the first free row. */
export function layoutMarkers(times: number[], duration: number, width: number) {
  const rowEnds: number[] = [];
  return [...new Set(times.map((time) => Math.round(time * 10) / 10))].sort((a, b) => a - b).map((time) => {
    const tick = Math.min(time / duration, 1) * width;
    const left = Math.max(0, Math.min(tick - LABEL_WIDTH / 2, width - LABEL_WIDTH));
    const free = rowEnds.findIndex((end) => end <= left);
    const row = free === -1 ? rowEnds.length : free;
    rowEnds[row] = left + LABEL_WIDTH;
    return { time, tick, left, row };
  });
}

/** A time ruler under the video with a marker per note. */
export function Timeline({ video, times }: { video: HTMLVideoElement | null; times: number[] }) {
  const { time: position, duration } = useVideoClock(video);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  const ready = !!video && duration > 0 && width > 0;
  const markers = ready ? layoutMarkers(times, duration, width) : [];
  const rows = Math.max(1, ...markers.map((marker) => marker.row + 1));
  const current = currentNoteTime(markers.map((marker) => marker.time), position);
  // A long tick every 1, 5, 10... seconds, whichever leaves room for the five short ones between.
  const second = width / duration;
  const step = [1, 5, 10, 30].find((seconds) => seconds * second >= 25) ?? 60;
  const ticks = (color: string, gap: number, height: number) =>
    `repeating-linear-gradient(to right, var(--${color}) 0 1px, transparent 1px ${gap}px) 0 0 / 100% ${height}px no-repeat`;

  return (
    <div
      ref={ref}
      role="group"
      aria-label="Notes on the timeline"
      className="relative mt-3"
      style={{
        height: RULER_HEIGHT + rows * ROW_HEIGHT,
        background: ready ? `${ticks("foreground", step * second, 18)}, ${ticks("muted", (step / 5) * second, 9)}` : undefined,
      }}
    >
      {ready && (
        <div
          aria-hidden="true"
          className="absolute top-0 left-0 h-7 w-0.75 bg-accent transition-transform duration-200 ease-linear"
          style={{ transform: `translateX(${Math.min(position / duration, 1) * width - 1.5}px)` }}
        />
      )}
      {markers.map(({ time, tick, left, row }) => (
        <div key={time}>
          <div aria-hidden="true" className="absolute top-0 h-6 w-0.5 bg-accent" style={{ left: tick - 1 }} />
          <button
            type="button"
            aria-label={`Go to note at ${formatTime(time)}`}
            aria-current={time === current ? "true" : undefined}
            onClick={() => seekTo(video!, time)}
            className="group absolute grid h-11 w-16 cursor-pointer place-items-center text-sm font-bold tabular-nums"
            style={{ left, top: RULER_HEIGHT + row * ROW_HEIGHT }}
          >
            <span className="rounded-md px-1.5 py-1 transition-colors group-hover:bg-panel group-aria-[current=true]:bg-accent group-aria-[current=true]:text-on-accent">{formatTime(time)}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
