"use client";

import { useState, type FormEvent } from "react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import type { Sport, Submission } from "@/lib/api/types";
import { deleteErrorMessage, useChangeSubmissions, useUpdateSubmission } from "@/lib/hooks/useFeed";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";
import { sportLabels } from "@/lib/sports";

function EditForm({ submission, userId, onDone }: { submission: Submission; userId: string; onDone: () => void }) {
  const update = useUpdateSubmission(userId, submission.id);
  const [title, setTitle] = useState(submission.title);
  const [sport, setSport] = useState<Sport | "">(submission.sport ?? "");

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || update.isPending) return;
    update.mutate({ title: title.trim(), ...(sport && { sport }) }, { onSuccess: onDone });
  }

  return (
    <form onSubmit={save} aria-label={`Edit ${submission.title}`} className="grid gap-4 pb-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-3">
      <label className="min-w-0 text-sm font-medium">Title
        <input autoFocus required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} className="mt-1 block w-full font-normal field" />
      </label>
      <label className="min-w-0 text-sm font-medium">Sport
        <select value={sport} onChange={(event) => setSport(event.target.value as Sport)} className="mt-1 block w-full font-normal field">
          {!submission.sport && <option value="">Not set</option>}
          {Object.entries(sportLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button variant="primary" type="submit" disabled={update.isPending || !title.trim()}>{update.isPending ? "Saving..." : "Save"}</Button>
        <Button disabled={update.isPending} onClick={onDone}>Cancel</Button>
      </div>
      {update.isError && <Message tone="error" className="text-sm sm:col-span-2">{submissionErrorMessage(update.error)}</Message>}
    </form>
  );
}

/** Opens the title and sport of one submission for editing. */
export function EditSubmission({ submission, userId }: { submission: Submission; userId: string }) {
  const [open, setOpen] = useState(false);
  if (open) return <EditForm submission={submission} userId={userId} onDone={() => setOpen(false)} />;
  return (
    <div className="pb-4 sm:px-3">
      <Button onClick={() => setOpen(true)}>Edit<span className="sr-only"> {submission.title}</span></Button>
    </div>
  );
}

/** Hides or deletes the selected submissions. */
export function SelectionActions({ selected, userId, onChanged }: { selected: Submission[]; userId: string; onChanged: (ids: string[]) => void }) {
  const change = useChangeSubmissions(userId);
  const ids = selected.map((submission) => submission.id);
  // A clip sent to one coach is never public, so there is nothing to hide.
  const shown = selected.filter((submission) => submission.is_public).map((submission) => submission.id);
  // The selection being confirmed, so changing it asks again.
  const [confirming, setConfirming] = useState("");
  const asking = ids.length > 0 && confirming === ids.join();
  const failure = change.data?.failed ? change.data : null;

  function run(kind: "delete" | "hide") {
    change.mutate({ ids: kind === "delete" ? ids : shown, change: kind }, {
      onSuccess: ({ done }) => { setConfirming(""); onChanged(done); },
    });
  }

  return (
    <div className="card mb-4 space-y-3">
      <p role="status" className="text-muted">
        {asking
          ? `This deletes ${ids.length === 1 ? "the clip, its review, chat and comments" : `${ids.length} clips with their reviews, chats and comments`} for everyone. It cannot be undone.`
          : ids.length ? `${ids.length} selected` : "Select the submissions to make private or delete."}
      </p>
      <div className="flex flex-wrap gap-3">
        {asking ? (
          <>
            <Button autoFocus disabled={change.isPending} onClick={() => setConfirming("")}>Keep {ids.length === 1 ? "it" : "them"}</Button>
            <Button className="text-danger" disabled={change.isPending} onClick={() => run("delete")}>{change.isPending ? "Deleting..." : `Yes, delete ${ids.length === 1 ? "it" : "them"}`}</Button>
          </>
        ) : (
          <>
            <Button disabled={change.isPending || !shown.length} onClick={() => run("hide")}>Make private{shown.length > 0 && ` (${shown.length})`}</Button>
            <Button disabled={change.isPending || !ids.length} onClick={() => { change.reset(); setConfirming(ids.join()); }}>Delete{ids.length > 0 && ` (${ids.length})`}</Button>
          </>
        )}
      </div>
      {failure && <Message tone="error" className="text-sm">{failure.failed} could not be changed. {deleteErrorMessage(failure.error)}</Message>}
    </div>
  );
}
