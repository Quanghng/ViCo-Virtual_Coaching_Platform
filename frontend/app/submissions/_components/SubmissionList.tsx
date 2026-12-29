"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { StatusBadge } from "@/components/StatusBadge";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import type { SubmissionStatus } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { SUBMISSION_PAGE_SIZE, submissionErrorMessage, submissionStatusLabels, useCreateSubmission, useSubmissions } from "@/lib/hooks/useSubmissions";
import { coachErrorMessage, useCoaches } from "@/lib/hooks/useCoaches";

export function SubmissionList() {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const [status, setStatus] = useState<SubmissionStatus | "">("");
  const [offset, setOffset] = useState(0);
  const [title, setTitle] = useState("");
  const [coachId, setCoachId] = useState("");
  const submissions = useSubmissions(userId, status, offset);
  const create = useCreateSubmission(userId);
  const coaches = useCoaches(user.data?.role === "MEMBER" ? userId : undefined);
  const coach = coaches.data?.find((t) => t.id === coachId);
  useRealtimeEvents(!!userId);
  const router = useRouter();

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || !title.trim() || !coach) return;
    try {
      const submission = await create.mutateAsync({ title: title.trim(), coach_id: coach.id });
      router.push(`/submissions/${submission.id}`);
    } catch {
      return;
    }
  }

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link className="underline" href="/profile">Sign in</Link></p>;

  return (
    <>
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1>{user.data.role === "COACH" ? "Assigned submissions" : user.data.role === "ADMIN" ? "All submissions" : "My submissions"}</h1>
        </div>
        <Button variant="icon" title="Refresh submissions" aria-label="Refresh submissions" onClick={() => void submissions.refetch()} disabled={submissions.isFetching}>
          <RefreshCw size={18} aria-hidden="true" />
        </Button>
      </header>

      {user.data.role === "MEMBER" && (
        <section className="mb-8 border-y py-6" aria-labelledby="new-submission">
          <h2 id="new-submission" className="mb-4">New submission</h2>
          <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="submission-title" className="mb-1 block text-sm">Title</label>
              <input id="submission-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} disabled={create.isPending} className="w-full field" />
            </div>
            <div className="min-w-0">
              <label htmlFor="coach" className="mb-1 block text-sm">Coach</label>
              <select id="coach" required value={coach ? coachId : ""} onChange={(event) => setCoachId(event.target.value)} disabled={create.isPending || !coaches.data?.length} className="w-full field">
                <option value="">{coaches.isPending ? "Loading coaches..." : "Choose a coach"}</option>
                {coaches.data?.map((t) => <option key={t.id} value={t.id}>{[t.full_name ?? "Unnamed coach", t.is_verified && "Verified", t.specialization].filter(Boolean).join(" - ")}</option>)}
              </select>
              {coaches.isError && <Message tone="error" className="mt-1 text-sm">{coachErrorMessage(coaches.error)}</Message>}
              {coaches.data?.length === 0 && <p className="mt-1 text-sm text-muted">No coaches are available yet.</p>}
              {/* Names and specializations are free text, so only this badge proves the option's "Verified". */}
              {coach?.is_verified && <p className="mt-2"><VerifiedBadge /></p>}
              {coach?.bio && <p className="mt-2 whitespace-pre-wrap wrap-break-word text-sm text-muted">{coach.bio}</p>}
            </div>
            {create.isError && <Message tone="error" className="sm:col-span-2">{submissionErrorMessage(create.error)}</Message>}
            <Button variant="primary" type="submit" disabled={create.isPending || !title.trim() || !coach} className="justify-self-start">
              {create.isPending ? "Creating..." : "Create submission"}
            </Button>
          </form>
        </section>
      )}

      <section aria-label="Submissions">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label htmlFor="submission-status" className="text-sm">Status</label>
          <select id="submission-status" value={status} onChange={(event) => { setStatus(event.target.value as SubmissionStatus | ""); setOffset(0); }} className="max-w-full field">
            <option value="">All statuses</option>
            {Object.entries(submissionStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {submissions.isFetching && !submissions.isPending && <span role="status" className="text-sm text-muted">Updating...</span>}
        </div>
        {submissions.isPending && <p role="status">Loading submissions...</p>}
        {submissions.isError && <Message tone="error" className="py-4">{submissionErrorMessage(submissions.error)}</Message>}
        {!submissions.isError && submissions.data?.length === 0 && <Message tone="empty">No submissions found.</Message>}
        {!submissions.isError && submissions.data && (
          <ul className="divide-y border-y">
            {submissions.data.map((submission) => (
              <li key={submission.id}>
                <Link href={`/submissions/${submission.id}`} className="grid min-w-0 gap-2 px-1 py-4 hover:bg-panel sm:grid-cols-[minmax(0,1fr)_12rem]">
                  <div className="min-w-0">
                    <p className="wrap-break-word font-medium">{submission.title}</p>
                    <p className="mt-1 wrap-break-word text-xs text-muted">{user.data.role === "COACH" ? `From ${submission.member_name ?? "Unnamed member"}` : `To ${submission.coach_name ?? "Unnamed coach"}`}</p>
                  </div>
                  <div className="text-sm sm:text-right">
                    <p><StatusBadge status={submission.status} /></p>
                    <time dateTime={submission.created_at} className="text-xs text-muted">{new Date(submission.created_at).toLocaleDateString()}</time>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <nav aria-label="Submission pages" className="mt-4 flex items-center justify-end gap-3">
          <Button variant="icon" aria-label="Previous page" title="Previous page" disabled={offset === 0 || submissions.isFetching} onClick={() => setOffset(Math.max(0, offset - SUBMISSION_PAGE_SIZE))}><ArrowLeft size={18} aria-hidden="true" /></Button>
          <span className="text-sm">Page {offset / SUBMISSION_PAGE_SIZE + 1}</span>
          <Button variant="icon" aria-label="Next page" title="Next page" disabled={submissions.isFetching || submissions.isError || submissions.data?.length !== SUBMISSION_PAGE_SIZE} onClick={() => setOffset(offset + SUBMISSION_PAGE_SIZE)}><ArrowRight size={18} aria-hidden="true" /></Button>
        </nav>
      </section>
    </>
  );
}