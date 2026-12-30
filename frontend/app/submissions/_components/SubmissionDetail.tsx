"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
import type { Submission, SubmissionStatus } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { releaseErrorMessage, useReleaseClip, useSetClipPublic } from "@/lib/hooks/useFeed";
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

/** Who can watch a feed clip, with the switch for its member. */
function FeedVisibility({ submission, userId }: { submission: Submission; userId: string }) {
  const change = useSetClipPublic(userId, submission.id);
  const shown = submission.is_public;
  return (
    <section aria-label="Who can watch" className="card space-y-3">
      <p className="text-muted">
        {shown
          ? "This clip is public: everyone signed in to ViCo can watch it in the feed. The feedback and the chat are not shown there."
          : `This clip is private: only you, ${submission.coach_id ? "your coach" : "the coach who picks it"} and the administrators can watch it.`}
        {!submission.coach_id && (shown ? " When a coach picks it, the review and the chat open here." : " Coaches can't pick it until you make it public.")}
      </p>
      <Button disabled={change.isPending} onClick={() => change.mutate(!shown)}>{change.isPending ? "Saving..." : shown ? "Make private" : "Make public"}</Button>
      {change.isError && <Message tone="error" className="text-sm">{submissionErrorMessage(change.error)}</Message>}
    </section>
  );
}

function GiveBack({ submission, userId }: { submission: Submission; userId: string }) {
  const release = useReleaseClip(userId, submission.id);
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  return (
    <section aria-label="Give the clip back" className="card space-y-3">
      <p className="text-muted">
        {confirming ? "You lose access to this clip, its chat and any feedback you have not submitted." : "Can't review this clip? Give it back so another coach can pick it."}
      </p>
      <div className="flex flex-wrap gap-3">
        {confirming && <Button disabled={release.isPending} onClick={() => setConfirming(false)}>Keep it</Button>}
        <Button disabled={release.isPending} onClick={() => confirming ? release.mutate(undefined, { onSuccess: () => router.push("/feed") }) : setConfirming(true)}>
          {release.isPending ? "Giving back..." : confirming ? "Yes, give it back" : "Give back"}
        </Button>
      </div>
      {release.isError && <Message tone="error" className="text-sm">{releaseErrorMessage(release.error)}</Message>}
    </section>
  );
}

export function SubmissionDetail({ submissionId }: { submissionId: string }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const query = useSubmission(userId, submissionId);
  const review = useReview(query.data ? userId : undefined, submissionId);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [playerActions, setPlayerActions] = useState<HTMLDivElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [draftTimes, setDraftTimes] = useState<number[] | null>(null);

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
          to <span className="text-foreground">{submission.coach_id ? submission.coach_name ?? "Unnamed coach" : submission.is_public ? "the feed" : "no coach yet"}</span>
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
        // The bottom padding on phones lets the end of the page scroll clear of the chat button.
        <div className={submission.coach_id ? "grid gap-8 pb-20 md:grid-cols-[minmax(0,1fr)_3.5rem] md:pb-0 xl:grid-cols-[minmax(0,1fr)_22rem_3.5rem]" : "mx-auto max-w-5xl"}>
          <div className="min-w-0 space-y-6">
            {!playable && header}
            {asset && playable && (
              <MediaPlayer key={`${userId}:${asset.id}`} ref={setVideo} actionsRef={setPlayerActions} locked={drawing} assetId={asset.id} userId={user.data.id}>
                <Timeline video={video} times={draftTimes ?? review.data?.annotations.map((note) => note.timestamp_seconds) ?? []} />
              </MediaPlayer>
            )}
            {playable && header}
            {isOwner && <MediaUploader key={submission.id} submissionId={submission.id} disabled={submission.status !== "DRAFT" || submission.media_asset !== null} />}
            {submission.status === "DRAFT" && !isOwner && <Message tone="empty">{submission.member_name ?? "The member"} has not uploaded a clip yet.</Message>}
            {["PENDING", "UPLOADED", "TRANSCODING"].includes(submission.status) && <ClipProgress status={submission.status} />}
            {submission.status === "FAILED" && <Message tone="error">The clip could not be prepared for playback.{isOwner && " This submission cannot take another upload, so create a new one to try again."}</Message>}
            {isOwner && submission.is_public !== null && submission.status !== "FAILED" && <FeedVisibility submission={submission} userId={user.data.id} />}
            {submission.coach_id === userId && submission.is_public !== null && submission.status === "READY" && <GiveBack submission={submission} userId={user.data.id} />}
          </div>
          {submission.coach_id && (
            <>
              <div className="min-w-0 md:col-start-1 xl:col-start-2">
                <ReviewPanel submissionId={submission.id} submissionStatus={submission.status} coachId={submission.coach_id} user={user.data} coachName={submission.coach_name} video={video} playerActions={playerActions} onDraftTimes={setDraftTimes} onDrawing={setDrawing} />
              </div>
              <div className="md:col-start-2 md:row-span-2 md:row-start-1 xl:col-start-3 xl:row-span-1">
                <ChatPanel key={submission.conversation_id} conversationId={submission.conversation_id} userId={user.data.id} coachName={submission.coach_name} />
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}
