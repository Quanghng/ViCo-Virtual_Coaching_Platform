"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";

import type { SubmissionStatus } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { SUBMISSION_PAGE_SIZE, submissionErrorMessage, submissionStatusLabels, useCreateSubmission, useSubmissions } from "@/lib/hooks/useSubmissions";
import { trainerErrorMessage, useTrainers } from "@/lib/hooks/useTrainers";

export function SubmissionList() {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const [status, setStatus] = useState<SubmissionStatus | "">("");
  const [offset, setOffset] = useState(0);
  const [title, setTitle] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const submissions = useSubmissions(userId, status, offset);
  const create = useCreateSubmission(userId);
  const trainers = useTrainers(user.data?.role === "CLIENT" ? userId : undefined);
  const trainer = trainers.data?.find((t) => t.id === trainerId);
  useRealtimeEvents(!!userId);
  const router = useRouter();

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || !title.trim() || !trainer) return;
    try {
      const submission = await create.mutateAsync({ title: title.trim(), trainer_id: trainer.id });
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
          <p className="text-sm text-gray-500">ViCo</p>
          <h1 className="text-2xl font-semibold">{user.data.role === "TRAINER" ? "Assigned submissions" : user.data.role === "ADMIN" ? "All submissions" : "My submissions"}</h1>
        </div>
        <button type="button" title="Refresh submissions" aria-label="Refresh submissions" onClick={() => void submissions.refetch()} disabled={submissions.isFetching} className="rounded border p-2 disabled:opacity-50">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>

      {user.data.role === "CLIENT" && (
        <section className="mb-8 border-y py-6" aria-labelledby="new-submission">
          <h2 id="new-submission" className="mb-4 text-lg font-medium">New submission</h2>
          <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="submission-title" className="mb-1 block text-sm">Title</label>
              <input id="submission-title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} disabled={create.isPending} className="w-full rounded border bg-transparent p-2" />
            </div>
            <div className="min-w-0">
              <label htmlFor="trainer" className="mb-1 block text-sm">Trainer</label>
              <select id="trainer" required value={trainer ? trainerId : ""} onChange={(event) => setTrainerId(event.target.value)} disabled={create.isPending || !trainers.data?.length} className="w-full rounded border bg-background p-2">
                <option value="">{trainers.isPending ? "Loading trainers..." : "Choose a trainer"}</option>
                {trainers.data?.map((t) => <option key={t.id} value={t.id}>{[t.full_name ?? "Unnamed trainer", t.specialization].filter(Boolean).join(" - ")}</option>)}
              </select>
              {trainers.isError && <p role="alert" className="mt-1 text-sm text-red-600">{trainerErrorMessage(trainers.error)}</p>}
              {trainers.data?.length === 0 && <p className="mt-1 text-sm text-gray-500">No trainers are available yet.</p>}
              {trainer?.bio && <p className="mt-2 whitespace-pre-wrap wrap-break-word text-sm text-gray-500">{trainer.bio}</p>}
            </div>
            {create.isError && <p role="alert" className="text-red-600 sm:col-span-2">{submissionErrorMessage(create.error)}</p>}
            <button type="submit" disabled={create.isPending || !title.trim() || !trainer} className="justify-self-start rounded bg-black px-4 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-black">
              {create.isPending ? "Creating..." : "Create submission"}
            </button>
          </form>
        </section>
      )}

      <section aria-label="Submissions">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label htmlFor="submission-status" className="text-sm">Status</label>
          <select id="submission-status" value={status} onChange={(event) => { setStatus(event.target.value as SubmissionStatus | ""); setOffset(0); }} className="max-w-full rounded border bg-background p-2 text-sm">
            <option value="">All statuses</option>
            {Object.entries(submissionStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {submissions.isFetching && !submissions.isPending && <span role="status" className="text-sm text-gray-500">Updating...</span>}
        </div>
        {submissions.isPending && <p role="status">Loading submissions...</p>}
        {submissions.isError && <p role="alert" className="py-4 text-red-600">{submissionErrorMessage(submissions.error)}</p>}
        {!submissions.isError && submissions.data?.length === 0 && <p className="py-8 text-gray-500">No submissions found.</p>}
        {!submissions.isError && submissions.data && (
          <ul className="divide-y border-y">
            {submissions.data.map((submission) => (
              <li key={submission.id}>
                <Link href={`/submissions/${submission.id}`} className="grid min-w-0 gap-2 px-1 py-4 hover:bg-gray-50 sm:grid-cols-[minmax(0,1fr)_12rem] dark:hover:bg-white/5">
                  <div className="min-w-0">
                    <p className="wrap-break-word font-medium">{submission.title}</p>
                    <p className="mt-1 wrap-break-word text-xs text-gray-500">{user.data.role === "TRAINER" ? `Client: ${submission.client_name ?? "Unnamed client"}` : `Trainer: ${submission.trainer_name ?? "Unnamed trainer"}`}</p>
                  </div>
                  <div className="text-sm sm:text-right">
                    <p>{submissionStatusLabels[submission.status]}</p>
                    <time dateTime={submission.created_at} className="text-xs text-gray-500">{new Date(submission.created_at).toLocaleDateString()}</time>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <nav aria-label="Submission pages" className="mt-4 flex items-center justify-end gap-3">
          <button type="button" aria-label="Previous page" title="Previous page" disabled={offset === 0 || submissions.isFetching} onClick={() => setOffset(Math.max(0, offset - SUBMISSION_PAGE_SIZE))} className="rounded border p-2 disabled:opacity-40"><ArrowLeft size={18} aria-hidden="true" /></button>
          <span className="text-sm">Page {offset / SUBMISSION_PAGE_SIZE + 1}</span>
          <button type="button" aria-label="Next page" title="Next page" disabled={submissions.isFetching || submissions.isError || submissions.data?.length !== SUBMISSION_PAGE_SIZE} onClick={() => setOffset(offset + SUBMISSION_PAGE_SIZE)} className="rounded border p-2 disabled:opacity-40"><ArrowRight size={18} aria-hidden="true" /></button>
        </nav>
      </section>
    </>
  );
}