"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { RefreshCw } from "lucide-react";

import { EditSubmission, SelectionActions } from "@/app/submissions/_components/SubmissionActions";
import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { Pager } from "@/components/Pager";
import { StatusBadge } from "@/components/StatusBadge";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import type { Sport, SubmissionStatus } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { SUBMISSION_PAGE_SIZE, submissionErrorMessage, submissionStatusLabels, useCreateSubmission, useSubmissions } from "@/lib/hooks/useSubmissions";
import { coachErrorMessage, useCoaches } from "@/lib/hooks/useCoaches";
import { sportLabels } from "@/lib/sports";

export function SubmissionList({ initialCoachId = "" }: { initialCoachId?: string }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const [status, setStatus] = useState<SubmissionStatus | "">("");
  const [offset, setOffset] = useState(0);
  const [editing, setEditing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [sport, setSport] = useState<Sport>("BADMINTON");
  const [toFeed, setToFeed] = useState(false);
  const [coachId, setCoachId] = useState(initialCoachId);
  const submissions = useSubmissions(userId, status, offset);
  const create = useCreateSubmission(userId);
  const coaches = useCoaches(user.data?.role === "MEMBER" ? userId : undefined);
  const coach = coaches.data?.find((t) => t.id === coachId);
  const canCreate = !!title.trim() && (toFeed || !!coach);
  const router = useRouter();

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (create.isPending || !canCreate) return;
    try {
      const submission = await create.mutateAsync({ title: title.trim(), coach_id: toFeed ? null : coach!.id, sport });
      router.push(`/submissions/${submission.id}`);
    } catch {
      return;
    }
  }

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link className="underline" href="/profile">Sign in</Link></p>;

  const isMember = user.data.role === "MEMBER";
  return (
    <>
      <header className="mb-8 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto">{user.data.role === "COACH" ? "Assigned submissions" : user.data.role === "ADMIN" ? "All submissions" : "My submissions"}</h1>
        {isMember && <Button variant="primary" className="lg:hidden" onClick={() => document.getElementById("submission-title")?.focus()}>New submission</Button>}
        <Button variant="icon" title="Refresh submissions" aria-label="Refresh submissions" onClick={() => void submissions.refetch()} disabled={submissions.isFetching}>
          <RefreshCw size={18} aria-hidden="true" />
        </Button>
      </header>

      {/* The list comes first, so a phone opens on it; the button above jumps to the form. */}
      <div className={isMember ? "grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]" : "max-w-4xl"}>
        <section aria-label="Submissions">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <label htmlFor="submission-status" className="text-sm">Status</label>
            <select id="submission-status" value={status} onChange={(event) => { setStatus(event.target.value as SubmissionStatus | ""); setOffset(0); setSelectedIds([]); }} className="max-w-full field">
              <option value="">All statuses</option>
              {Object.entries(submissionStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {isMember && (editing || !!submissions.data?.length) && (
              <Button className="ml-auto" onClick={() => { setEditing(!editing); setSelectedIds([]); }}>{editing ? "Done" : "Edit submissions"}</Button>
            )}
          </div>
          {editing && !submissions.isError && !!submissions.data?.length && (
            <SelectionActions
              selected={submissions.data.filter((submission) => selectedIds.includes(submission.id))}
              userId={user.data.id}
              onChanged={(ids) => setSelectedIds((current) => current.filter((id) => !ids.includes(id)))}
            />
          )}
          {submissions.isPending && <p role="status">Loading submissions...</p>}
          {submissions.isError && <Message tone="error" className="py-4">{submissionErrorMessage(submissions.error)}</Message>}
          {!submissions.isError && submissions.data?.length === 0 && (
            <Message tone="empty">
              {status ? "No submissions with this status." : offset > 0 ? "No more submissions." : isMember ? "No submissions yet. Give your clip a title and choose who gets it to start." : "No submissions yet. Clips sent for review appear here."}
            </Message>
          )}
          {!submissions.isError && !!submissions.data?.length && (
            <ul className="divide-y border-y">
              {submissions.data.map((submission) => {
                const row = "grid min-w-0 gap-x-6 gap-y-3 py-4 transition-colors hover:bg-panel sm:px-3";
                const summary = (
                  <>
                    <div className="min-w-0">
                      <p className="wrap-break-word text-lg font-semibold">{submission.title}</p>
                      <p className="mt-0.5 wrap-break-word text-sm text-muted">{user.data.role === "COACH" ? `From ${submission.member_name ?? "Unnamed member"}` : !submission.coach_id ? (submission.is_public ? "To the feed" : "Private, no coach yet") : `To ${submission.coach_name ?? "Unnamed coach"}`}</p>
                    </div>
                    <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end sm:gap-0.5">
                      <p className="flex"><StatusBadge status={submission.status} /></p>
                      <time dateTime={submission.created_at} className="text-sm text-muted">{new Date(submission.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time>
                    </div>
                  </>
                );
                return (
                  <li key={submission.id}>
                    {editing ? (
                      <>
                        <label className={`${row} cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center sm:grid-cols-[auto_minmax(0,1fr)_auto]`}>
                          <input type="checkbox" aria-label={`Select ${submission.title}`} className="size-5 accent-accent max-sm:row-span-2" checked={selectedIds.includes(submission.id)} onChange={(event) => setSelectedIds(event.target.checked ? [...selectedIds, submission.id] : selectedIds.filter((id) => id !== submission.id))} />
                          {summary}
                        </label>
                        <EditSubmission submission={submission} userId={user.data.id} />
                      </>
                    ) : (
                      <Link href={`/submissions/${submission.id}`} className={`${row} sm:grid-cols-[minmax(0,1fr)_auto]`}>{summary}</Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <Pager label="Submission pages" offset={offset} pageSize={SUBMISSION_PAGE_SIZE} count={submissions.isError ? undefined : submissions.data?.length} busy={submissions.isFetching} onChange={(next) => { setOffset(next); setSelectedIds([]); }} />
        </section>

        {isMember && (
          <section className="card" aria-labelledby="new-submission">
            <h2 id="new-submission" className="mb-4">New submission</h2>
            <form onSubmit={handleCreate} className="grid gap-4">
              <div className="min-w-0">
                <label htmlFor="submission-title" className="mb-1 block text-sm font-medium">Title</label>
                <input id="submission-title" autoFocus={!!initialCoachId} required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} disabled={create.isPending} className="w-full field" />
              </div>
              <div className="min-w-0">
                <label htmlFor="sport" className="mb-1 block text-sm font-medium">Sport</label>
                <select id="sport" value={sport} onChange={(event) => setSport(event.target.value as Sport)} disabled={create.isPending} className="w-full field">
                  {Object.entries(sportLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <fieldset disabled={create.isPending}>
                <legend className="mb-1 text-sm font-medium">Who gets it</legend>
                <label className="flex min-h-11 items-center gap-3"><input type="radio" name="destination" className="size-5 accent-accent" checked={!toFeed} onChange={() => setToFeed(false)} />One coach I choose</label>
                <label className="flex min-h-11 items-center gap-3"><input type="radio" name="destination" className="size-5 accent-accent" checked={toFeed} onChange={() => setToFeed(true)} />The feed</label>
              </fieldset>
              {toFeed ? (
                <p className="text-sm text-muted">Everyone signed in to ViCo can watch the clip, comment on it and see your name, also after a coach reviews it. You can make it private at any time. The chat stays between you, your coach and the administrators, and so does the feedback unless you share it.</p>
              ) : (
                <div className="min-w-0">
                  <label htmlFor="coach" className="mb-1 block text-sm font-medium">Coach</label>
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
              )}
              {create.isError && <Message tone="error" className="text-sm">{submissionErrorMessage(create.error)}</Message>}
              <Button variant="primary" type="submit" disabled={create.isPending || !canCreate} className="justify-self-start">
                {create.isPending ? "Creating..." : "Create submission"}
              </Button>
              <p className="text-sm text-muted">You add the clip in the next step.</p>
            </form>
          </section>
        )}
      </div>
    </>
  );
}