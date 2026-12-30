"use client";

import { useEffect, useState } from "react";

/** 62.5 -> "1:02.5". Tenths are the precision of notes everywhere in the app. */
export function formatTime(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, "0")}`;
}

/** Accepts "1:02.5" and plain seconds, with a dot or a comma. Null when it is not a time. */
export function parseTime(text: string): number | null {
  const match = /^(?:(\d{1,3}):(?=[0-5]?\d(?:\.|$)))?(\d{0,5}\.?\d+)$/.exec(text.trim().replace(",", "."));
  return match && Math.round((Number(match[1] ?? 0) * 60 + Number(match[2])) * 10) / 10;
}

/** The time of the note being played: the last one at or before the position. */
export function currentNoteTime(times: number[], position: number): number | undefined {
  const passed = times.filter((time) => time <= position + 0.05);
  return passed.length ? Math.max(...passed) : undefined;
}

/** Stops at the moment, so the frame and its drawing can be studied. */
export function seekTo(video: HTMLVideoElement, seconds: number) {
  video.pause();
  video.currentTime = seconds;
  // On a phone the notes are below the video, so bring it back into view.
  video.scrollIntoView({ block: "nearest" });
}

const clockEvents = ["timeupdate", "seeking", "loadedmetadata", "durationchange", "emptied"];

function readClock(video: HTMLVideoElement | null) {
  return { time: video?.currentTime ?? 0, duration: video && Number.isFinite(video.duration) ? video.duration : 0 };
}

/** Position and duration in seconds. The duration is 0 until the clip has loaded. */
export function useVideoClock(video: HTMLVideoElement | null) {
  const [clock, setClock] = useState(() => readClock(video));
  useEffect(() => {
    if (!video) return;
    const read = () => setClock(readClock(video));
    clockEvents.forEach((name) => video.addEventListener(name, read));
    return () => clockEvents.forEach((name) => video.removeEventListener(name, read));
  }, [video]);
  return clock;
}
