"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Timer, Trash2 } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { currentNoteTime, formatTime, parseTime, seekTo, useVideoClock } from "@/app/submissions/_components/clipTime";
import { reviewErrorMessage, useCreateReview, useReview, useUpdateReview } from "@/lib/hooks/useReview";
import type { Review, ReviewAnnotation, ReviewUpdate, User } from "@/lib/api/types";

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
}

interface ReviewFormProps {
  initial?: Review;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (input: ReviewUpdate) => void;
  onCancel?: () => void;
  video: HTMLVideoElement | null;
  onDraftTimes?: (times: number[] | null) => void;
}

const timeError = "Enter each time as minutes and seconds, such as 0:02.5.";

function ReviewForm({ initial, submitLabel, pending, error, onSubmit, onCancel, video, onDraftTimes }: ReviewFormProps) {
  const [feedback, setFeedback] = useState(initial?.feedback ?? "");
  const [timestamp, setTimestamp] = useState("");
  const [annotationContent, setAnnotationContent] = useState("");
  // Timestamps stay text while they are edited, so a field can be cleared and retyped.
  const [annotations, setAnnotations] = useState(
    () => initial?.annotations.map((a) => ({ timestamp: formatTime(a.timestamp_seconds), content: a.content })) ?? [],
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    onDraftTimes?.(annotations.map((item) => parseTime(item.timestamp)).filter((time) => time !== null));
    return () => onDraftTimes?.(null);
  }, [annotations, onDraftTimes]);

  function addAnnotation() {
    const seconds = parseTime(timestamp);
    if (seconds === null || !annotationContent.trim()) {
      setValidationError(seconds === null ? timeError : "Enter text for the annotation.");
      return;
    }
    setAnnotations((current) => [...current, { timestamp: formatTime(seconds), content: annotationContent.trim() }]);
    setTimestamp("");
    setAnnotationContent("");
    setValidationError(null);
  }

  function editAnnotation(index: number, change: { timestamp?: string; content?: string }) {
    setAnnotations((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...change } : item));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!feedback.trim()) {
      setValidationError("Enter feedback before submitting the review.");
      return;
    }
    if (annotationContent.trim()) {
      setValidationError("Add the annotation you are writing, or clear it.");
      return;
    }
    if (annotations.some((item) => !item.content.trim())) {
      setValidationError("Enter text for every annotation, or remove it.");
      return;
    }
    const parsed: ReviewUpdate["annotations"] = [];
    for (const item of annotations) {
      const seconds = parseTime(item.timestamp);
      if (seconds === null) {
        setValidationError(timeError);
        return;
      }
      parsed.push({ timestamp_seconds: seconds, content: item.content.trim() });
    }
    setValidationError(null);
    onSubmit({ feedback: feedback.trim(), annotations: parsed });
  }

  return (
    <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
      <div className="space-y-1">
        <label htmlFor="review-feedback" className="text-sm font-medium">Feedback</label>
        <textarea id="review-feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)} rows={5} maxLength={20000} className="block w-full field" />
      </div>
      <fieldset className="space-y-4 border-t pt-4">
        <legend className="float-left mb-3 w-full text-sm font-medium">Timestamped annotations</legend>
        <div className="clear-both space-y-3">
          <div className="space-y-1">
            <label htmlFor="annotation-timestamp" className="text-sm">Time</label>
            <div className="flex gap-2">
              <input id="annotation-timestamp" inputMode="decimal" autoComplete="off" placeholder="0:02.5" value={timestamp} onChange={(event) => setTimestamp(event.target.value)} className="w-24 field tabular-nums" />
              <Button disabled={!video} onClick={() => setTimestamp(formatTime(video!.currentTime))} className="flex-1 text-sm"><Timer size={18} aria-hidden="true" />Use current time</Button>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="annotation-content" className="text-sm">Annotation</label>
            <textarea id="annotation-content" rows={2} value={annotationContent} onChange={(event) => setAnnotationContent(event.target.value)} maxLength={4000} className="block w-full field" />
          </div>
          <Button onClick={addAnnotation}>Add</Button>
        </div>
        {annotations.length > 0 && (
          <ol className="divide-y border-t">
            {annotations.map((annotation, index) => (
              <li key={index} className="space-y-2 py-4">
                <div className="flex gap-2">
                  <input aria-label={`Time of annotation ${index + 1}`} inputMode="decimal" autoComplete="off" required value={annotation.timestamp} onChange={(event) => editAnnotation(index, { timestamp: event.target.value })} className="mr-auto w-24 field tabular-nums" />
                  <Button variant="icon" disabled={!video} aria-label={`Set annotation ${index + 1} to the current time`} title="Use current time" onClick={() => editAnnotation(index, { timestamp: formatTime(video!.currentTime) })}><Timer size={18} aria-hidden="true" /></Button>
                  <Button variant="icon" aria-label={`Remove annotation ${index + 1}`} title="Remove" onClick={() => setAnnotations((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={18} aria-hidden="true" /></Button>
                </div>
                <textarea aria-label={`Text of annotation ${index + 1}`} rows={2} required maxLength={4000} value={annotation.content} onChange={(event) => editAnnotation(index, { content: event.target.value })} className="block w-full field" />
              </li>
            ))}
          </ol>
        )}
      </fieldset>
      {validationError && <Message tone="error" className="text-sm">{validationError}</Message>}
      {!!error && <Message tone="error" className="text-sm">{reviewErrorMessage(error)}</Message>}
      <div className="flex gap-2">
        <Button variant="primary" type="submit" disabled={pending}>{pending ? "Saving..." : submitLabel}</Button>
        {onCancel && <Button disabled={pending} onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

/** The whole row seeks. The note being played is highlighted. */
function NoteList({ annotations, video }: { annotations: ReviewAnnotation[]; video: HTMLVideoElement | null }) {
  const { time: position, duration } = useVideoClock(video);
  const current = duration > 0 ? currentNoteTime(annotations.map((note) => note.timestamp_seconds), position) : undefined;
  return (
    <ol className="-mx-3">
      {annotations.map((note) => (
        <li key={note.id} className={`relative rounded-lg px-3 py-2 transition-colors ${note.timestamp_seconds === current ? "bg-selected" : video ? "hover:bg-panel" : ""}`}>
          <button type="button" disabled={!video} onClick={() => seekTo(video!, note.timestamp_seconds)} className="font-bold text-accent tabular-nums after:absolute after:inset-0 enabled:cursor-pointer">{formatTime(note.timestamp_seconds)}</button>
          <p className="whitespace-pre-wrap wrap-break-word">{note.content}</p>
        </li>
      ))}
    </ol>
  );
}

export function ReviewPanel({ submissionId, submissionStatus, coachId, user, coachName, video = null, onDraftTimes }: ReviewPanelProps) {
  const reviewQuery = useReview(user.id, submissionId);
  const createReview = useCreateReview(user.id, submissionId);
  const updateReview = useUpdateReview(user.id, submissionId);
  const [editing, setEditing] = useState(false);

  const isAssignedCoach = user.role === "COACH" && user.id === coachId;
  const review = reviewQuery.data;
  const canCreate = isAssignedCoach && submissionStatus === "READY" && !review;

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
          <Button onClick={() => { updateReview.reset(); setEditing(true); }}>Edit review</Button>
        )}
      </div>
      {review && !editing && (
        <div className="mt-1 space-y-4">
          <p className="text-sm text-muted">{coachName && `${coachName}, `}<time dateTime={review.created_at}>{new Date(review.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time></p>
          <p className="whitespace-pre-wrap wrap-break-word">{review.feedback}</p>
          {review.annotations.length > 0 && <NoteList annotations={review.annotations} video={video} />}
        </div>
      )}
      {review && editing && (
        <ReviewForm
          key="edit"
          video={video}
          onDraftTimes={onDraftTimes}
          initial={review}
          submitLabel="Save changes"
          pending={updateReview.isPending}
          error={updateReview.error}
          onSubmit={(input) => updateReview.mutate(input, { onSuccess: () => setEditing(false) })}
          onCancel={() => setEditing(false)}
        />
      )}
      {!review && !canCreate && <Message tone="empty" className="mt-3">No review has been submitted yet.</Message>}
      {canCreate && (
        <ReviewForm
          key="create"
          video={video}
          onDraftTimes={onDraftTimes}
          submitLabel="Submit review"
          pending={createReview.isPending}
          error={createReview.error}
          onSubmit={(input) => createReview.mutate({ submission_id: submissionId, ...input })}
        />
      )}
    </section>
  );
}
