"use client";

import { useState } from "react";
import type { FormEvent } from "react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { reviewErrorMessage, useCreateReview, useReview, useUpdateReview } from "@/lib/hooks/useReview";
import type { Review, ReviewUpdate, User } from "@/lib/api/types";

interface ReviewPanelProps {
  submissionId: string;
  submissionStatus: string;
  trainerId: string;
  user: User;
}

interface ReviewFormProps {
  initial?: Review;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (input: ReviewUpdate) => void;
  onCancel?: () => void;
}

function ReviewForm({ initial, submitLabel, pending, error, onSubmit, onCancel }: ReviewFormProps) {
  const [feedback, setFeedback] = useState(initial?.feedback ?? "");
  const [timestamp, setTimestamp] = useState("");
  const [annotationContent, setAnnotationContent] = useState("");
  // Timestamps stay text while they are edited, so a field can be cleared and retyped.
  const [annotations, setAnnotations] = useState(
    () => initial?.annotations.map((a) => ({ timestamp: String(a.timestamp_seconds), content: a.content })) ?? [],
  );
  const [validationError, setValidationError] = useState<string | null>(null);

  function addAnnotation() {
    const seconds = Number(timestamp);
    if (!Number.isFinite(seconds) || seconds < 0 || !annotationContent.trim()) {
      setValidationError("Enter a non-negative timestamp and annotation.");
      return;
    }
    setAnnotations((current) => [...current, { timestamp: String(seconds), content: annotationContent.trim() }]);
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
    if (annotations.some((item) => !item.content.trim())) {
      setValidationError("Enter text for every annotation, or remove it.");
      return;
    }
    setValidationError(null);
    onSubmit({
      feedback: feedback.trim(),
      annotations: annotations.map((item) => ({ timestamp_seconds: Number(item.timestamp), content: item.content.trim() })),
    });
  }

  return (
    <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
      <div className="space-y-1">
        <label htmlFor="review-feedback" className="text-sm font-medium">Feedback</label>
        <textarea id="review-feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)} rows={5} maxLength={20000} className="w-full field" />
      </div>
      <fieldset className="space-y-3 rounded-xl border p-4">
        <legend className="px-1 text-sm font-medium">Timestamped annotations</legend>
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
          <div className="space-y-1"><label htmlFor="annotation-timestamp" className="text-sm">Time (seconds)</label><input id="annotation-timestamp" type="number" min="0" step="0.1" value={timestamp} onChange={(event) => setTimestamp(event.target.value)} className="w-full field" /></div>
          <div className="space-y-1"><label htmlFor="annotation-content" className="text-sm">Annotation</label><input id="annotation-content" value={annotationContent} onChange={(event) => setAnnotationContent(event.target.value)} maxLength={4000} className="w-full field" /></div>
          <Button onClick={addAnnotation}>Add</Button>
        </div>
        {annotations.length > 0 && (
          <ol className="space-y-2 text-sm">
            {annotations.map((annotation, index) => (
              <li key={index} className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-center">
                <input aria-label={`Time of annotation ${index + 1} (seconds)`} type="number" min="0" step="any" required value={annotation.timestamp} onChange={(event) => editAnnotation(index, { timestamp: event.target.value })} className="w-full field" />
                <textarea aria-label={`Text of annotation ${index + 1}`} rows={1} required maxLength={4000} value={annotation.content} onChange={(event) => editAnnotation(index, { content: event.target.value })} className="w-full field" />
                <button type="button" aria-label={`Remove annotation ${index + 1}`} onClick={() => setAnnotations((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="underline">Remove</button>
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

export function ReviewPanel({ submissionId, submissionStatus, trainerId, user }: ReviewPanelProps) {
  const reviewQuery = useReview(user.id, submissionId);
  const createReview = useCreateReview(user.id, submissionId);
  const updateReview = useUpdateReview(user.id, submissionId);
  const [editing, setEditing] = useState(false);

  const isAssignedTrainer = user.role === "TRAINER" && user.id === trainerId;
  const review = reviewQuery.data;
  const canCreate = isAssignedTrainer && submissionStatus === "READY" && !review;

  if (reviewQuery.isPending) return <section className="border-b py-6"><p role="status">Loading review...</p></section>;
  // Only a failed first load: a failed refetch must not discard what the trainer is typing.
  if (reviewQuery.isLoadingError) {
    return <section className="border-b py-6" aria-labelledby="review-heading"><h2 id="review-heading">Review</h2><Message tone="error" className="mt-3">{reviewErrorMessage(reviewQuery.error)}</Message></section>;
  }

  return (
    <section className="border-b py-6" aria-labelledby="review-heading">
      <div className="flex items-center justify-between gap-4">
        <h2 id="review-heading">Review</h2>
        {review && isAssignedTrainer && !editing && (
          <Button onClick={() => { updateReview.reset(); setEditing(true); }}>Edit review</Button>
        )}
      </div>
      {review && !editing && (
        <div className="mt-4 space-y-5">
          <p className="whitespace-pre-wrap">{review.feedback}</p>
          {review.annotations.length > 0 && (
            <ol className="space-y-3 border-l-2 pl-4">
              {review.annotations.map((annotation) => (
                <li key={annotation.id}>
                  <p className="font-medium">{annotation.timestamp_seconds.toFixed(1)}s</p>
                  <p className="whitespace-pre-wrap text-sm">{annotation.content}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {review && editing && (
        <ReviewForm
          key="edit"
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
          submitLabel="Submit review"
          pending={createReview.isPending}
          error={createReview.error}
          onSubmit={(input) => createReview.mutate({ submission_id: submissionId, ...input })}
        />
      )}
    </section>
  );
}
