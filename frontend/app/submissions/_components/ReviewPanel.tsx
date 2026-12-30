"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { createPortal } from "react-dom";
import { MessageSquarePlus, Pencil, PencilLine, Timer, Trash2 } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { ClipDrawing, DrawingBoard } from "@/app/submissions/_components/ClipDrawing";
import { currentNoteTime, formatTime, parseTime, seekTo, useVideoClock } from "@/app/submissions/_components/clipTime";
import { reviewErrorMessage, useCreateReview, useReview, useUpdateReview } from "@/lib/hooks/useReview";
import type { AnnotationShape, Review, ReviewAnnotation, ReviewUpdate, User } from "@/lib/api/types";

interface ReviewPanelProps {
  submissionId: string;
  submissionStatus: string;
  coachId: string;
  user: User;
  coachName?: string | null;
  /** The player's video element, null while there is nothing to play. */
  video?: HTMLVideoElement | null;
  /** Times of the notes being written, null when the form closes. Must be stable. */
  onDraftTimes?: (times: number[] | null) => void;
  /** The place next to the player's speed menu, for the note buttons. */
  playerActions?: HTMLElement | null;
  /** True while the drawing tools are open. Must be stable. */
  onDrawing?: (drawing: boolean) => void;
}

interface NoteStart {
  time: number;
  drawing: boolean;
}

interface ReviewFormProps {
  initial?: Review;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (input: ReviewUpdate) => void;
  onCancel?: () => void;
  /** Saves the notes each time one is finished. Only for a review that exists already. */
  onSaveNotes?: (annotations: ReviewUpdate["annotations"]) => void;
  video: HTMLVideoElement | null;
  onDraftTimes?: (times: number[] | null) => void;
  playerActions: HTMLElement | null;
  onDrawing?: (drawing: boolean) => void;
  /** Opens the form with the note at this time. */
  start?: NoteStart;
}

interface DraftNote {
  id: number;
  // Stays text while it is edited, so the field can be cleared and retyped.
  timestamp: string;
  content: string;
  shapes: AnnotationShape[];
}

interface Draft {
  notes: DraftNote[];
  /** The note being edited under the video. */
  openId: number | null;
}

const toTenth = (seconds: number) => parseTime(formatTime(seconds))!;

/** An open note that was left empty disappears. */
function closeNote({ notes, openId }: Draft): Draft {
  return { notes: notes.filter((note) => note.id !== openId || note.content.trim() || note.shapes.length), openId: null };
}

/** Opens the note at this time, or a new one. */
function openNoteAt(draft: Draft, time: number): Draft {
  const { notes } = closeNote(draft);
  const existing = notes.find((note) => parseTime(note.timestamp) === time);
  if (existing) return { notes, openId: existing.id };
  const id = Math.max(-1, ...notes.map((note) => note.id)) + 1;
  return { notes: [...notes, { id, timestamp: formatTime(time), content: "", shapes: [] }], openId: id };
}

/** "Add note" and "Draw" next to the speed menu: they work on the moment the clip is at. */
function NoteActions({ video, container, times, onOpen }: { video: HTMLVideoElement; container: HTMLElement; times: number[]; onOpen: (start: NoteStart) => void }) {
  const { time } = useVideoClock(video);
  const existing = video.paused && times.includes(toTenth(time));
  function open(drawing: boolean) {
    const current = toTenth(video.currentTime);
    // Show the exact frame the saved time leads to.
    seekTo(video, current);
    onOpen({ time: current, drawing });
  }
  return createPortal(
    <>
      <Button onClick={() => open(false)}><MessageSquarePlus size={18} aria-hidden="true" />{existing ? "Edit note" : "Add note"}</Button>
      <Button onClick={() => open(true)}><Pencil size={18} aria-hidden="true" />Draw</Button>
    </>,
    container,
  );
}

/** The same for notes that would be saved the same. */
function notesKey(notes: Pick<ReviewAnnotation, "timestamp_seconds" | "content" | "shapes">[]) {
  return JSON.stringify(notes.map((note) => JSON.stringify([
    toTenth(note.timestamp_seconds), note.content, note.shapes.map((shape) => [shape.tool, shape.points, shape.text ?? null]),
  ])).sort());
}

const timeError = "Enter each time as minutes and seconds, such as 0:02.5.";

function ReviewForm({ initial, submitLabel, pending, error, onSubmit, onCancel, onSaveNotes, video, onDraftTimes, playerActions, onDrawing, start }: ReviewFormProps) {
  const [feedback, setFeedback] = useState(initial?.feedback ?? "");
  const [draft, setDraft] = useState<Draft>(() => {
    const notes = initial?.annotations.map((a, id) => ({ id, timestamp: formatTime(a.timestamp_seconds), content: a.content, shapes: a.shapes })) ?? [];
    return start ? openNoteAt({ notes, openId: null }, start.time) : { notes, openId: null };
  });
  const [drawing, setDrawing] = useState(start?.drawing ?? false);
  const [validationError, setValidationError] = useState<string | null>(null);
  // The last save came from a note, so its outcome shows next to the note.
  const [fromNote, setFromNote] = useState(false);
  const annotations = draft.notes;
  const open = annotations.find((note) => note.id === draft.openId);
  const drawn = annotations.map((note) => ({
    time: parseTime(note.timestamp),
    content: note.id === draft.openId ? "" : note.content, // it is in the editor under the video
    shapes: note.shapes,
  }));

  useEffect(() => {
    onDraftTimes?.(annotations.map((item) => parseTime(item.timestamp)).filter((time) => time !== null));
    return () => onDraftTimes?.(null);
  }, [annotations, onDraftTimes]);

  useEffect(() => {
    onDrawing?.(drawing);
    return () => onDrawing?.(false);
  }, [drawing, onDrawing]);

  function editNote(id: number, change: Partial<DraftNote>) {
    setDraft((current) => ({ ...current, notes: current.notes.map((note) => note.id === id ? { ...note, ...change } : note) }));
  }

  function removeNote(id: number) {
    setDraft((current) => ({ notes: current.notes.filter((note) => note.id !== id), openId: current.openId === id ? null : current.openId }));
  }

  function drawOn(note: DraftNote) {
    const time = parseTime(note.timestamp) ?? toTenth(video!.currentTime);
    seekTo(video!, time);
    setDraft((current) => ({ ...(current.openId === note.id ? current : closeNote(current)), openId: note.id }));
    editNote(note.id, { timestamp: formatTime(time) });
    setDrawing(true);
  }

  function stopDrawing(shapes?: AnnotationShape[]) {
    if (shapes) {
      editNote(open!.id, { shapes });
      if (open!.content.trim()) saveNotes(annotations.map((note) => note.id === open!.id ? { ...note, shapes } : note));
    }
    // Cancelling, or drawing nothing, on a new note leaves nothing behind.
    if (!open!.content.trim() && !(shapes ?? open!.shapes).length) setDraft(closeNote);
    setDrawing(false);
  }

  /** The notes as the API takes them, or null after showing what is wrong. */
  function readNotes(notes: DraftNote[]): ReviewUpdate["annotations"] | null {
    if (notes.some((item) => !item.content.trim())) {
      setValidationError("Enter text for every annotation, or remove it.");
      return null;
    }
    const parsed: ReviewUpdate["annotations"] = [];
    for (const item of notes) {
      const seconds = parseTime(item.timestamp);
      if (seconds === null) {
        setValidationError(timeError);
        return null;
      }
      parsed.push({ timestamp_seconds: seconds, content: item.content.trim(), shapes: item.shapes });
    }
    setValidationError(null);
    return parsed;
  }

  function saveNotes(notes: DraftNote[]) {
    if (!initial || !onSaveNotes) return;
    setFromNote(true);
    const parsed = readNotes(notes);
    // Saving tells the other person, so not when nothing changed.
    if (parsed && notesKey(parsed) !== notesKey(initial.annotations)) onSaveNotes(parsed);
  }

  function finishNote() {
    if (open!.shapes.length && !open!.content.trim()) {
      setFromNote(true);
      setValidationError("Write a few words about this drawing first.");
      return;
    }
    const closed = closeNote(draft);
    setDraft(closed);
    setValidationError(null);
    saveNotes(closed.notes);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFromNote(false);
    if (!feedback.trim()) {
      setValidationError("Enter feedback before submitting the review.");
      return;
    }
    const parsed = readNotes(annotations);
    if (parsed) onSubmit({ feedback: feedback.trim(), annotations: parsed });
  }

  // The form closes after a full save, so nothing may change meanwhile.
  const closing = pending && !fromNote;
  const problem = validationError ?? (error ? reviewErrorMessage(error) : null);
  const saved = !!initial && !!onSaveNotes && notesKey(annotations.map((note) => ({ ...note, timestamp_seconds: parseTime(note.timestamp) ?? -1 }))) === notesKey(initial.annotations);

  return (
    <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
      {video && playerActions && !closing && (
        <NoteActions
          video={video}
          container={playerActions}
          times={drawn.flatMap((note) => note.time ?? [])}
          onOpen={({ time, drawing: draw }) => { setDraft((current) => openNoteAt(current, time)); setDrawing(draw); }}
        />
      )}
      {video && !drawing && <ClipDrawing video={video} notes={drawn} />}
      {video && open && drawing && <DrawingBoard video={video} initial={open.shapes} onDone={stopDrawing} onCancel={() => stopDrawing()} />}
      {video?.parentElement && open && !drawing && !closing && createPortal(
        <NoteEditor key={open.id} note={open} video={video} onChange={(change) => editNote(open.id, change)} onDraw={() => drawOn(open)} onRemove={() => removeNote(open.id)} onDone={finishNote} />,
        video.parentElement,
      )}
      {video?.parentElement && fromNote && createPortal(
        <div className="mt-3 px-4 text-sm sm:px-0">
          {problem ? <Message tone="error">{problem}</Message> : <p role="status" className="text-muted">{pending ? "Saving..." : saved ? "Note saved." : ""}</p>}
        </div>,
        video.parentElement,
      )}
      <div className="space-y-1">
        <label htmlFor="review-feedback" className="text-sm font-medium">Feedback</label>
        <textarea id="review-feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)} rows={5} maxLength={20000} className="block w-full field" />
      </div>
      <fieldset disabled={drawing || closing} className="space-y-4 border-t pt-4">
        <legend className="float-left mb-3 w-full text-sm font-medium">Timestamped annotations</legend>
        {annotations.length === 0 && <p className="clear-both text-sm text-muted">Pause the clip and choose Add note or Draw under it.</p>}
        {annotations.length > 0 && (
          // As tall as the screen allows with the feedback above it and the save button below it.
          // The side padding keeps focus rings from being cut off.
          <ol aria-label="Annotations" className="clear-both -mx-1.5 max-h-[max(10rem,calc(100dvh-34rem))] divide-y overflow-y-auto border-y px-1.5">
            {annotations.map((annotation, index) => (
              <li key={annotation.id} className="space-y-2 py-4">
                <div className="flex gap-2">
                  <input aria-label={`Time of annotation ${index + 1}`} inputMode="decimal" autoComplete="off" required value={annotation.timestamp} onChange={(event) => editNote(annotation.id, { timestamp: event.target.value })} className="mr-auto w-24 field tabular-nums" />
                  <Button variant="icon" disabled={!video} aria-label={`Set annotation ${index + 1} to the current time`} title="Use current time" onClick={() => editNote(annotation.id, { timestamp: formatTime(video!.currentTime) })}><Timer size={18} aria-hidden="true" /></Button>
                  <Button variant="icon" disabled={!video} aria-label={`${annotation.shapes.length ? "Edit the drawing of" : "Draw on"} annotation ${index + 1}`} title={annotation.shapes.length ? "Edit drawing" : "Draw on the clip"} onClick={() => drawOn(annotation)}>{annotation.shapes.length ? <PencilLine size={18} aria-hidden="true" className="text-accent" /> : <Pencil size={18} aria-hidden="true" />}</Button>
                  <Button variant="icon" aria-label={`Remove annotation ${index + 1}`} title="Remove" onClick={() => removeNote(annotation.id)}><Trash2 size={18} aria-hidden="true" /></Button>
                </div>
                <textarea aria-label={`Text of annotation ${index + 1}`} rows={2} required maxLength={4000} value={annotation.content} onChange={(event) => editNote(annotation.id, { content: event.target.value })} className="block w-full field" />
              </li>
            ))}
          </ol>
        )}
      </fieldset>
      {problem && !fromNote && <Message tone="error" className="text-sm">{problem}</Message>}
      <div className="flex gap-2">
        <Button variant="primary" type="submit" className="grow" disabled={pending || drawing}>{pending ? "Saving..." : submitLabel}</Button>
        {onCancel && <Button disabled={pending} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** Edits one note right under the video, so the clip stays in sight on a phone. */
function NoteEditor({ note, video, onChange, onDraw, onRemove, onDone }: { note: DraftNote; video: HTMLVideoElement; onChange: (change: Partial<DraftNote>) => void; onDraw: () => void; onRemove: () => void; onDone: () => void }) {
  return (
    <div role="group" aria-label="Note" className="mt-3 space-y-2 px-4 sm:px-0">
      <textarea aria-label="Annotation" placeholder="What do you see at this moment?" autoFocus={!note.content} rows={2} maxLength={4000} value={note.content} onChange={(event) => onChange({ content: event.target.value })} className="block w-full field" />
      <div className="flex flex-wrap gap-2">
        <input aria-label="Time" inputMode="decimal" autoComplete="off" value={note.timestamp} onChange={(event) => onChange({ timestamp: event.target.value })} className="w-20 field tabular-nums" />
        <Button variant="icon" className="grow" aria-label="Use current time" title="Use current time" onClick={() => onChange({ timestamp: formatTime(video.currentTime) })}><Timer size={18} aria-hidden="true" /></Button>
        <Button variant="icon" className="grow" aria-label={note.shapes.length ? "Edit drawing" : "Draw on this note"} title={note.shapes.length ? "Edit drawing" : "Draw on this note"} onClick={onDraw}>{note.shapes.length ? <PencilLine size={18} aria-hidden="true" className="text-accent" /> : <Pencil size={18} aria-hidden="true" />}</Button>
        <Button variant="icon" className="grow" aria-label="Remove note" title="Remove note" onClick={onRemove}><Trash2 size={18} aria-hidden="true" /></Button>
        <Button variant="primary" className="grow" onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

/** The whole row seeks. The note being played is highlighted. */
function NoteList({ annotations, video }: { annotations: ReviewAnnotation[]; video: HTMLVideoElement | null }) {
  const { time: position, duration } = useVideoClock(video);
  const current = duration > 0 ? currentNoteTime(annotations.map((note) => note.timestamp_seconds), position) : undefined;
  return (
    <ol className="-mx-3">
      {video && <ClipDrawing video={video} notes={annotations.map((note) => ({ time: note.timestamp_seconds, content: note.content, shapes: note.shapes }))} />}
      {annotations.map((note) => (
        <li key={note.id} className={`relative rounded-lg px-3 py-2 transition-colors ${note.timestamp_seconds === current ? "bg-selected" : video ? "hover:bg-panel" : ""}`}>
          <button type="button" disabled={!video} onClick={() => seekTo(video!, note.timestamp_seconds)} className="font-bold text-accent tabular-nums after:absolute after:inset-0 enabled:cursor-pointer">{formatTime(note.timestamp_seconds)}</button>
          {note.shapes.length > 0 && <PencilLine size={16} role="img" aria-label="Has a drawing" className="ml-2 inline text-accent" />}
          <p className="whitespace-pre-wrap wrap-break-word">{note.content}</p>
        </li>
      ))}
    </ol>
  );
}

/** The feedback and its notes, to read. */
export function ReviewText({ review, coachName, video }: { review: Review; coachName?: string | null; video: HTMLVideoElement | null }) {
  return (
    <div className="mt-1 space-y-4">
      <p className="text-sm text-muted">{coachName && `${coachName}, `}<time dateTime={review.created_at}>{new Date(review.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time></p>
      <p className="whitespace-pre-wrap wrap-break-word">{review.feedback}</p>
      {review.annotations.length > 0 && <NoteList annotations={review.annotations} video={video} />}
    </div>
  );
}

export function ReviewPanel({ submissionId, submissionStatus, coachId, user, coachName, video = null, onDraftTimes, playerActions = null, onDrawing }: ReviewPanelProps) {
  const reviewQuery = useReview(user.id, submissionId);
  const createReview = useCreateReview(user.id, submissionId);
  const updateReview = useUpdateReview(user.id, submissionId);
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState<NoteStart>();

  const isAssignedCoach = user.role === "COACH" && user.id === coachId;
  const review = reviewQuery.data;
  const canCreate = isAssignedCoach && submissionStatus === "READY" && !review;

  function edit(from?: NoteStart) {
    updateReview.reset();
    setStart(from);
    setEditing(true);
  }

  if (reviewQuery.isPending) return <section><p role="status">Loading review...</p></section>;
  // Only a failed first load: a failed refetch must not discard what the coach is typing.
  if (reviewQuery.isLoadingError) {
    return (
      <section aria-labelledby="review-heading" className="space-y-3">
        <h2 id="review-heading">Review</h2>
        <Message tone="error" className="text-sm">{reviewErrorMessage(reviewQuery.error)}</Message>
        <Button disabled={reviewQuery.isFetching} onClick={() => void reviewQuery.refetch()}>Try again</Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="review-heading">
      <div className="flex items-center justify-between gap-4">
        <h2 id="review-heading">Review</h2>
        {review && isAssignedCoach && !editing && (
          <Button onClick={() => edit()}>Edit review</Button>
        )}
      </div>
      {review && isAssignedCoach && !editing && video && playerActions && (
        <NoteActions video={video} container={playerActions} times={review.annotations.map((note) => toTenth(note.timestamp_seconds))} onOpen={edit} />
      )}
      {review && !editing && <ReviewText review={review} coachName={coachName} video={video} />}
      {review && editing && (
        <ReviewForm
          key="edit"
          start={start}
          video={video}
          onDraftTimes={onDraftTimes}
          playerActions={playerActions}
          onDrawing={onDrawing}
          initial={review}
          submitLabel="Save changes"
          pending={updateReview.isPending}
          error={updateReview.error}
          onSubmit={(input) => updateReview.mutate(input, { onSuccess: () => setEditing(false) })}
          onCancel={() => setEditing(false)}
          onSaveNotes={(annotations) => updateReview.mutate({ feedback: review.feedback, annotations })}
        />
      )}
      {!review && !canCreate && <Message tone="empty" className="mt-3">No review has been submitted yet.</Message>}
      {canCreate && (
        <ReviewForm
          key="create"
          video={video}
          onDraftTimes={onDraftTimes}
          playerActions={playerActions}
          onDrawing={onDrawing}
          submitLabel="Submit review"
          pending={createReview.isPending}
          error={createReview.error}
          onSubmit={(input) => createReview.mutate({ submission_id: submissionId, ...input })}
        />
      )}
    </section>
  );
}
