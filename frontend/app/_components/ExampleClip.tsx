"use client";

import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";

import { CLIP_SECONDS, figureAt, GROUND } from "@/app/_components/pose";
import { currentNoteTime, formatTime } from "@/app/submissions/_components/clipTime";
import { Button } from "@/components/Button";

const notes = [
  { time: 2.3, text: "Good load. Sink a little lower before you push off." },
  { time: 3.8, text: "This is the height you want. Keep reaching forward." },
  { time: 5.8, text: "Bend the front knee sooner for a softer landing." },
];
const times = notes.map((note) => note.time);
const left = (time: number) => `${(time / CLIP_SECONDS) * 100}%`;

function Figure({ time, width, ghost }: { time: number; width: number; ghost?: boolean }) {
  const { head, body } = figureAt(time, (time / CLIP_SECONDS) * width);
  return (
    <g opacity={ghost ? 0.22 : 1}>
      <circle {...head} r={23} fill="currentColor" />
      <path d={body} fill="none" stroke="currentColor" strokeWidth={ghost ? 14 : 20} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

function Figures({ time, width, ghosts, className }: { time: number; width: number; ghosts: number; className: string }) {
  return (
    <svg viewBox={`0 60 ${width} ${GROUND - 50}`} aria-hidden="true" className={`w-full overflow-visible ${className}`}>
      {Array.from({ length: ghosts + 1 }, (_, index) => <Figure key={index} ghost time={(index / ghosts) * CLIP_SECONDS} width={width} />)}
      <Figure time={time} width={width} />
    </svg>
  );
}

/** A drawn clip that works like a real one: play it, drag the ruler, or select a note. */
export function ExampleClip() {
  const [time, setTime] = useState(3.8);
  const [playing, setPlaying] = useState(false);
  const current = currentNoteTime(times, time);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const elapsed = (now - last) / 1000;
      last = now;
      setTime((value) => Math.min(value + elapsed, CLIP_SECONDS));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const running = playing && time < CLIP_SECONDS;

  function seek(value: number) {
    setPlaying(false);
    setTime(value);
  }

  function handlePlay() {
    if (running) return setPlaying(false);
    // Reduced motion: step from note to note instead of animating.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return seek(times.find((value) => value > time) ?? times[0]);
    if (time >= CLIP_SECONDS) setTime(0);
    setPlaying(true);
  }

  return (
    <section aria-label="Example clip with notes">
      <div className="cobalt -mt-px overflow-hidden">
        <div className="mx-auto w-full max-w-screen-2xl px-12 pt-10 sm:px-24">
          <Figures time={time} width={640} ghosts={6} className="md:hidden" />
          <Figures time={time} width={1500} ghosts={13} className="hidden md:block" />
          <div className="relative">
            <div aria-hidden="true" className="ruler" />
            <div aria-hidden="true" className="absolute bottom-0 h-11 w-1 -translate-x-1/2 bg-on-accent" style={{ left: left(time) }} />
            <input
              type="range"
              aria-label="Position in the example clip"
              aria-valuetext={formatTime(time)}
              min={0}
              max={CLIP_SECONDS}
              step={0.1}
              value={time}
              onChange={(event) => seek(Number(event.target.value))}
              className="absolute -inset-x-3 bottom-0 h-11 cursor-ew-resize appearance-none rounded-lg bg-transparent [&::-moz-range-thumb]:opacity-0 [&::-webkit-slider-thumb]:h-11 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none"
            />
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-screen-2xl px-4 sm:px-24">
        <div className="relative flex flex-col gap-2 py-4 md:h-52 md:py-0">
          {notes.map((note) => (
            <button
              key={note.time}
              type="button"
              aria-current={note.time === current ? "true" : undefined}
              onClick={() => seek(note.time)}
              style={{ "--at": left(note.time) } as React.CSSProperties}
              className="cursor-pointer border-l-4 border-line px-4 py-3 text-left transition-colors hover:bg-panel aria-[current=true]:border-accent aria-[current=true]:bg-selected md:absolute md:left-(--at) md:h-44 md:w-1/6 md:py-5"
            >
              <span className="block text-xl font-bold tabular-nums text-accent">{formatTime(note.time)}</span>
              <span className="mt-1 block">{note.text}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Button onClick={handlePlay}>
            {running ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
            {running ? "Pause" : "Play the example"}
          </Button>
          <p className="text-sm text-muted">Drag the ruler or select a note. Real reviews work the same way.</p>
        </div>
      </div>
    </section>
  );
}
