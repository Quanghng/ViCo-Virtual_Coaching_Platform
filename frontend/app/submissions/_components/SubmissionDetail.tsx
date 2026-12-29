"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, CircleCheck, CircleDashed, LoaderCircle, RefreshCw } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { StatusBadge } from "@/components/StatusBadge";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { MediaUploader } from "@/app/upload/_components/MediaUploader";
import { ChatPanel } from "@/app/submissions/_components/ChatPanel";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { ReviewPanel } from "@/app/submissions/_components/ReviewPanel";
import { Timeline } from "@/app/submissions/_components/Timeline";
import type { SubmissionStatus } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { useReview } from "@/lib/hooks/useReview";
import { submissionErrorMessage, useSubmission } from "@/lib/hooks/useSubmissions";

const clipSteps = ["Upload", "Prepare for playback", "Review"];

/** Takes the place of the video until there is one to play. */
function ClipProgress({ status }: { status: SubmissionStatus }) {
  const step = status === "PENDING" ? 0 : 1;
  return (
    <div className="card">
      <ol className="flex flex-col gap-3 sm:flex-row sm:gap-8">
        {clipSteps.map((label, index) => {
          const Icon = index < step ? CircleCheck : index === step ? LoaderCircle : CircleDashed;
          return (
            <li key={label} aria-current={index === step ? "step" : undefined} className="flex items-center gap-2 text-muted aria-[current=step]:font-semibold aria-[current=step]:text-foreground">
              <Icon size={18} aria-hidden="true" className={index <= step ? "text-accent" : ""} />{label}
            </li>
          );
        })}
      </ol>
      <p className="mt-4 text-sm text-muted">
        {step === 0 ? "Waiting for the upload to finish." : "The upload is complete and the clip is being prepared."} This page updates by itself.
      </p>
    </div>
  );
}

export function SubmissionDetail({ submissionId }: { submissionId: string }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const query = useSubmission(userId, submissionId);
  const review = useReview(query.data ? userId : undefined, submissionId);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [draftTimes, setDraftTimes] = useState<number[] | null>(null);
  useRealtimeEvents(!!userId);

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link href="/profile" className="underline">Sign in</Link></p>;

  const submission = query.data;
  const asset = submission?.media_asset;
  const playable = asset?.status === "READY";
  const isOwner = submission?.member_id === userId && user.data.role === "MEMBER";
  const header = submission && (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <h1 className="wrap-break-word">{submission.title}</h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-1.5 wrap-break-word text-muted">
          From <span className="text-foreground">{submission.member_name ?? "Unnamed member"}</span>
          to <span className="text-foreground">{submission.coach_name ?? "Unnamed coach"}</span>
          {submission.coach_is_verified && <span className="flex text-foreground"><VerifiedBadge /></span>}
        </p>
        <p className="mt-1 text-sm text-muted">Created <time dateTime={submission.created_at}>{new Date(submission.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time></p>
      </div>
      <p role="status" className="flex shrink-0 sm:mt-2"><StatusBadge status={submission.status} /></p>
    </header>
  );

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-4">
        <Link href="/submissions" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"><ArrowLeft size={18} aria-hidden="true" />Submissions</Link>
        <Button variant="icon" aria-label="Refresh submission" title="Refresh submission" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={18} aria-hidden="true" /></Button>
      </div>
      {query.isPending && <p role="status">Loading submission...</p>}
      {query.isError && <Message tone="error">{submissionErrorMessage(query.error)}</Message>}
      {submission && !query.isError && (
        // The video comes first for phones and keyboards; on wide screens the review moves to its left.
        <div className="grid gap-8 md:grid-cols-2 xl:grid-cols-[18rem_minmax(0,1fr)_18rem]">
          <div className="min-w-0 space-y-6 md:col-span-2 xl:col-span-1 xl:col-start-2 xl:row-start-1">
            {!playable && header}
            {asset && playable && (
              <MediaPlayer key={`${userId}:${asset.id}`} ref={setVideo} assetId={asset.id} userId={user.data.id}>
                <Timeline video={video} times={draftTimes ?? review.data?.annotations.map((note) => note.timestamp_seconds) ?? []} />
              </MediaPlayer>
            )}
            {playable && header}
            {isOwner && <MediaUploader key={submission.id} submissionId={submission.id} disabled={submission.status !== "DRAFT" || submission.media_asset !== null} />}
            {submission.status === "DRAFT" && !isOwner && <Message tone="empty">{submission.member_name ?? "The member"} has not uploaded a clip yet.</Message>}
            {["PENDING", "UPLOADED", "TRANSCODING"].includes(submission.status) && <ClipProgress status={submission.status} />}
            {submission.status === "FAILED" && <Message tone="error">The clip could not be prepared for playback.{isOwner && " This submission cannot take another upload, so create a new one to try again."}</Message>}
          </div>
          <div className="min-w-0 xl:col-start-1 xl:row-start-1">
            <ReviewPanel submissionId={submission.id} submissionStatus={submission.status} coachId={submission.coach_id} user={user.data} coachName={submission.coach_name} video={video} onDraftTimes={setDraftTimes} />
          </div>
          <div className="min-w-0 xl:col-start-3 xl:row-start-1">
            <ChatPanel conversationId={submission.conversation_id} userId={user.data.id} coachName={submission.coach_name} />
          </div>
        </div>
      )}
    </>
  );
}
