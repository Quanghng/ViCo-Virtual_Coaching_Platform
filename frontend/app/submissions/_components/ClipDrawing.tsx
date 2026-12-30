"use client";

import { useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Circle, Minus, MoveUpRight, Pencil, Square, Triangle, Type, Undo2 } from "lucide-react";

import { Button } from "@/components/Button";
import { currentNoteTime, useVideoClock } from "@/app/submissions/_components/clipTime";
import type { AnnotationShape } from "@/lib/api/types";

type Point = [number, number];
type Tool = AnnotationShape["tool"];

const tools: { tool: Tool; label: string; icon: typeof Minus; hint: string }[] = [
  { tool: "line", label: "Line", icon: Minus, hint: "Drag from one end to the other." },
  { tool: "arrow", label: "Arrow", icon: MoveUpRight, hint: "Drag towards what the arrow points at." },
  { tool: "angle", label: "Angle", icon: Triangle, hint: "Drag the first side towards the corner." },
  { tool: "circle", label: "Circle", icon: Circle, hint: "Drag outwards from the centre." },
  { tool: "rectangle", label: "Rectangle", icon: Square, hint: "Drag from corner to corner." },
  { tool: "freehand", label: "Freehand", icon: Pencil, hint: "Draw on the clip." },
  { tool: "text", label: "Text", icon: Type, hint: "Type the text, then tap the clip to place it." },
];

/** How long a note's text and drawing stay up while the clip plays on, in seconds. */
const VISIBLE_SECONDS = 2;
/** Shorter drags are slips, in drawing units. */
const MIN_DRAG = 10;

/** The video frame in drawing units: its longest side is 1000. */
function frameSize(video: HTMLVideoElement) {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height) return { width: 1000, height: 562.5 };
  const scale = 1000 / Math.max(width, height);
  return { width: width * scale, height: height * scale };
}

export function angleDegrees([a, corner, b]: Point[]) {
  const between = Math.abs(Math.atan2(a[1] - corner[1], a[0] - corner[0]) - Math.atan2(b[1] - corner[1], b[0] - corner[0])) * 180 / Math.PI;
  return Math.round(between > 180 ? 360 - between : between);
}

function outline(tool: Tool, points: Point[]): string {
  const [[ax, ay], [bx, by] = [ax, ay]] = points;
  if (tool === "circle") {
    const r = Math.hypot(bx - ax, by - ay);
    return `M${ax - r} ${ay}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
  }
  if (tool === "rectangle") return `M${ax} ${ay}H${bx}V${by}H${ax}z`;
  const path = `M${points.map((point) => point.join(" ")).join("L")}`;
  if (tool !== "arrow") return path;
  const direction = Math.atan2(by - ay, bx - ax);
  const [left, right] = [2.6, -2.6].map((turn) => `${bx + 32 * Math.cos(direction + turn)} ${by + 32 * Math.sin(direction + turn)}`);
  return `${path}M${left}L${bx} ${by}L${right}`;
}

function Shape({ shape, width, height }: { shape: AnnotationShape; width: number; height: number }) {
  const points = shape.points.map(([x, y]): Point => [x * width, y * height]);
  let label = shape.text;
  let [x, y] = points[0];
  if (shape.tool === "angle" && points.length === 3) {
    // The degrees go outside the corner, away from both sides, and stay inside the frame.
    const [a, corner, b] = points;
    const toward = (point: Point) => Math.atan2(point[1] - corner[1], point[0] - corner[0]);
    const dx = Math.cos(toward(a)) + Math.cos(toward(b));
    const dy = Math.sin(toward(a)) + Math.sin(toward(b));
    const length = Math.hypot(dx, dy);
    label = `${angleDegrees(points)}°`;
    x = Math.min(Math.max(corner[0] - (length > 0.01 ? dx / length : 0) * 55, 45), width - 45);
    y = Math.min(Math.max(corner[1] - (length > 0.01 ? dy / length : 1) * 55, 25), height - 25);
  }
  const path = shape.tool === "text" ? null : outline(shape.tool, points);
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      {path && <path d={path} className="stroke-mark-edge" strokeWidth={11} />}
      {path && <path d={path} className="stroke-mark" strokeWidth={6} />}
      {label && <text x={x} y={y} textAnchor="middle" dominantBaseline="middle" fontSize={40} fontWeight={700} strokeWidth={8} paintOrder="stroke" className="fill-mark stroke-mark-edge">{label}</text>}
    </g>
  );
}

interface DrawnNote {
  time: number | null;
  content: string;
  shapes: AnnotationShape[];
}

/** The text and drawing of the note being played. It renders over the video, which belongs to MediaPlayer. */
export function ClipDrawing({ video, notes }: { video: HTMLVideoElement; notes: DrawnNote[] }) {
  const { time: position, duration } = useVideoClock(video);
  const current = currentNoteTime(notes.flatMap((note) => note.time ?? []), position);
  if (!video.parentElement || !duration || current === undefined || position >= current + VISIBLE_SECONDS) return null;
  const shown = notes.filter((note) => note.time === current);
  const shapes = shown.flatMap((note) => note.shapes);
  const texts = shown.map((note) => note.content.trim()).filter(Boolean);
  const size = frameSize(video);
  const words = shapes.flatMap((shape) => shape.text ?? []).join(", ");
  return createPortal(
    <>
      {shapes.length > 0 && (
        <svg role="img" aria-label={`Drawing on the clip${words && `: ${words}`}`} viewBox={`0 0 ${size.width} ${size.height}`} className="pointer-events-none absolute inset-x-0 top-0 aspect-video w-full">
          {shapes.map((shape, index) => <Shape key={index} shape={shape} {...size} />)}
        </svg>
      )}
      {texts.length > 0 && (
        // At the top, clear of the player's controls. The list next to the clip has the full text.
        <div role="note" aria-label="Note at this moment" className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center gap-1 p-2 sm:p-3">
          {texts.map((text, index) => <p key={index} className="line-clamp-3 max-w-lg rounded-lg bg-mark-edge/85 px-3 py-1.5 text-sm wrap-break-word text-white sm:text-base">{text}</p>)}
        </div>
      )}
    </>,
    video.parentElement,
  );
}

interface DrawingBoardProps {
  video: HTMLVideoElement;
  initial: AnnotationShape[];
  onDone: (shapes: AnnotationShape[]) => void;
  onCancel: () => void;
}

/** Drawing tools over the paused video. MediaPlayer hides its own controls meanwhile. */
export function DrawingBoard({ video, initial, onDone, onCancel }: DrawingBoardProps) {
  useVideoClock(video); // The frame size is only known once the clip has loaded.
  const [shapes, setShapes] = useState(initial);
  const [draft, setDraft] = useState<AnnotationShape | null>(null);
  const [tool, setTool] = useState<Tool>("line");
  const [text, setText] = useState("");
  const size = frameSize(video);

  function pointAt(event: PointerEvent<SVGSVGElement>): Point {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(event.currentTarget.getScreenCTM()!.inverse());
    const fraction = (value: number) => Math.round(Math.min(Math.max(value, 0), 1) * 10_000) / 10_000;
    return [fraction(x / size.width), fraction(y / size.height)];
  }

  function distance([ax, ay]: Point, [bx, by]: Point) {
    return Math.hypot((ax - bx) * size.width, (ay - by) * size.height);
  }

  function moveTo(shape: AnnotationShape, point: Point): AnnotationShape {
    if (shape.tool !== "freehand") return { ...shape, points: [...shape.points.slice(0, -1), point] };
    return distance(shape.points.at(-1)!, point) < 5 ? shape : { ...shape, points: [...shape.points, point] };
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const point = pointAt(event);
    if (tool === "text" && !text.trim()) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "text") setDraft({ tool, points: [point], text: text.trim() });
    else if (draft) setDraft({ ...draft, points: [...draft.points, point] }); // the second side of an angle
    else setDraft({ tool, points: tool === "freehand" ? [point] : [point, point] });
  }

  function finish(event: PointerEvent<SVGSVGElement>) {
    if (!draft || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const shape = moveTo(draft, pointAt(event));
    const { points } = shape;
    const slip = tool === "freehand" ? points.length < 2 : tool !== "text" && distance(points.at(-2)!, points.at(-1)!) < MIN_DRAG;
    if (tool === "angle" && (points.length === 2 || slip)) {
      setDraft(points.length === 2 && slip ? null : { ...shape, points: points.slice(0, 2) });
      return;
    }
    setDraft(null);
    if (slip) return;
    setShapes([...shapes, shape]);
    if (tool === "text") setText("");
  }

  if (!video.parentElement) return null;
  return createPortal(
    <>
      <svg
        role="img"
        aria-label="Drawing area"
        viewBox={`0 0 ${size.width} ${size.height}`}
        className="absolute inset-x-0 top-0 aspect-video w-full cursor-crosshair touch-none select-none"
        onPointerDown={start}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const point = pointAt(event);
          setDraft((current) => current && moveTo(current, point));
        }}
        onPointerUp={finish}
        onPointerCancel={() => setDraft(null)}
      >
        {/* Catches the pointer everywhere, also beside a portrait clip. */}
        <rect x={-5000} y={-5000} width={10_000} height={10_000} fill="transparent" />
        {[...shapes, ...(draft ? [draft] : [])].map((shape, index) => <Shape key={index} shape={shape} {...size} />)}
      </svg>
      <div role="group" aria-label="Drawing tools" className="mt-3 space-y-2 px-4 sm:px-0">
        <div className="flex flex-wrap gap-1.5">
          {tools.map(({ tool: value, label, icon: Icon }) => (
            <Button key={value} variant={tool === value ? "primary" : "icon"} className={tool === value ? "w-11 grow px-0!" : "grow"} aria-label={label} title={label} aria-pressed={tool === value} onClick={() => { setTool(value); setDraft(null); }}>
              <Icon size={18} aria-hidden="true" />
            </Button>
          ))}
        </div>
        {tool === "text" && <input aria-label="Text to place" autoFocus autoComplete="off" maxLength={40} value={text} onChange={(event) => setText(event.target.value)} className="block w-full field" />}
        <p role="status" className="text-sm text-muted">{tool === "angle" && draft ? "Now drag the second side, from the corner outwards." : tools.find((item) => item.tool === tool)!.hint}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" className="grow" onClick={() => onDone(shapes)}>Done</Button>
          <Button className="grow" disabled={!draft && !shapes.length} onClick={() => draft ? setDraft(null) : setShapes(shapes.slice(0, -1))}><Undo2 size={18} aria-hidden="true" />Undo</Button>
          <Button className="grow" onClick={onCancel}>Cancel drawing</Button>
        </div>
      </div>
    </>,
    video.parentElement,
  );
}
