"use client";

import { useState } from "react";
import type { FormEvent } from "react";

import { isAxiosError } from "axios";

import { reviewErrorMessage, useCreateReview, useReview } from "@/lib/hooks/useReview";
import type { ReviewAnnotationCreate, User } from "@/lib/api/types";

interface ReviewPanelProps {
  submissionId: string;
  submissionStatus: string;
  trainerId: string;
  user: User;
}

export function ReviewPanel({ submissionId, submissionStatus, trainerId, user }: ReviewPanelProps) {
  const reviewQuery = useReview(user.id, submissionId);
  const createReview = useCreateReview(user.id, submissionId);
  const [feedback, setFeedback] = useState("");
  const [timestamp, setTimestamp] = useState("");
  const [annotationContent, setAnnotationContent] = useState("");
  const [annotations, setAnnotations] = useState<ReviewAnnotationCreate[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  const canCreate = user.role === "TRAINER" && user.id === trainerId && submissionStatus === "READY";
  const review = reviewQuery.data;
  const missingReview = reviewQuery.isError && isAxiosError(reviewQuery.error) &&
    reviewQuery.error.response?.status === 404;

  function addAnnotation() {
    const seconds = Number(timestamp);
    if (!Number.isFinite(seconds) || seconds < 0 || !annotationContent.trim()) {
      setValidationError("Enter a non-negative timestamp and annotation.");
      return;
    }
    setAnnotations((current) => [...current, {
      timestamp_seconds: seconds,
      content: annotationContent.trim(),
    }]);
    setTimestamp("");
    setAnnotationContent("");
    setValidationError(null);
  }

  function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!feedback.trim()) {
      setValidationError("Enter feedback before submitting the review.");
      return;
    }
    setValidationError(null);
    createReview.mutate({
      submission_id: submissionId,
      feedback: feedback.trim(),
      annotations,
    });
  }

  if (reviewQuery.isPending) return <section className="border-b py-6"><p role="status">Loading review...</p></section>;
  if (reviewQuery.isError && !missingReview) {
    return <section className="border-b py-6" aria-labelledby="review-heading"><h2 id="review-heading" className="text-lg font-medium">Review</h2><p role="alert" className="mt-3 text-red-600">{reviewErrorMessage(reviewQuery.error)}</p></section>;
  }

  return (
    <section className="border-b py-6" aria-labelledby="review-heading">
      <h2 id="review-heading" className="text-lg font-medium">Review</h2>
      {review && (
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
      {missingReview && !canCreate && <p className="mt-3 text-sm text-gray-600">No review has been submitted yet.</p>}
      {canCreate && (
        <form className="mt-5 space-y-4" onSubmit={submitReview}>
          <div className="space-y-1">
            <label htmlFor="review-feedback" className="text-sm font-medium">Feedback</label>
            <textarea id="review-feedback" value={feedback} onChange={(event) => setFeedback(event.target.value)} rows={5} maxLength={20000} className="w-full rounded border p-2" />
          </div>
          <fieldset className="space-y-3 rounded border p-4">
            <legend className="px-1 text-sm font-medium">Timestamped annotations</legend>
            <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
              <div className="space-y-1"><label htmlFor="annotation-timestamp" className="text-sm">Time (seconds)</label><input id="annotation-timestamp" type="number" min="0" step="0.1" value={timestamp} onChange={(event) => setTimestamp(event.target.value)} className="w-full rounded border p-2" /></div>
              <div className="space-y-1"><label htmlFor="annotation-content" className="text-sm">Annotation</label><input id="annotation-content" value={annotationContent} onChange={(event) => setAnnotationContent(event.target.value)} className="w-full rounded border p-2" /></div>
              <button type="button" onClick={addAnnotation} className="rounded border px-3 py-2 text-sm">Add</button>
            </div>
            {annotations.length > 0 && <ol className="space-y-2 text-sm">{annotations.map((annotation, index) => <li key={`${annotation.timestamp_seconds}-${index}`} className="flex items-start justify-between gap-3"><span><strong>{annotation.timestamp_seconds.toFixed(1)}s</strong> {annotation.content}</span><button type="button" onClick={() => setAnnotations((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="underline">Remove</button></li>)}</ol>}
          </fieldset>
          {validationError && <p role="alert" className="text-sm text-red-600">{validationError}</p>}
          {createReview.isError && <p role="alert" className="text-sm text-red-600">{reviewErrorMessage(createReview.error)}</p>}
          <button type="submit" disabled={createReview.isPending} className="rounded bg-black px-4 py-2 text-white disabled:opacity-50">{createReview.isPending ? "Submitting..." : "Submit review"}</button>
        </form>
      )}
    </section>
  );
}