"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { StatusBadge } from "@/components/StatusBadge";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { MediaUploader } from "@/app/upload/_components/MediaUploader";
import { ChatPanel } from "@/app/submissions/_components/ChatPanel";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { ReviewPanel } from "@/app/submissions/_components/ReviewPanel";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { submissionErrorMessage, useSubmission } from "@/lib/hooks/useSubmissions";

export function SubmissionDetail({ submissionId }: { submissionId: string }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const query = useSubmission(userId, submissionId);
  useRealtimeEvents(!!userId);

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link href="/profile" className="underline">Sign in</Link></p>;

  const submission = query.data;
  return (
    <>
      <div className="mb-6 flex items-center justify-between gap-4">
        <Link href="/submissions" className="text-sm underline">Submissions</Link>
        <Button variant="icon" aria-label="Refresh submission" title="Refresh submission" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={18} aria-hidden="true" /></Button>
      </div>
      {query.isPending && <p role="status">Loading submission...</p>}
      {query.isError && <Message tone="error">{submissionErrorMessage(query.error)}</Message>}
      {submission && !query.isError && (
        <>
          <header className="mb-6">
            <h1 className="wrap-break-word">{submission.title}</h1>
            <p role="status" className="mt-3"><StatusBadge status={submission.status} /></p>
          </header>
          <dl className="grid gap-4 border-y py-6 text-sm sm:grid-cols-2">
            <div className="min-w-0"><dt className="text-muted">Coach</dt><dd className="mt-1 wrap-break-word">{submission.coach_name ?? "Unnamed coach"}</dd>{submission.coach_is_verified && <dd className="mt-1"><VerifiedBadge /></dd>}</div>
            <div className="min-w-0"><dt className="text-muted">Member</dt><dd className="mt-1 wrap-break-word">{submission.member_name ?? "Unnamed member"}</dd></div>
            <div><dt className="text-muted">Submitted</dt><dd className="mt-1"><time dateTime={submission.created_at}>{new Date(submission.created_at).toLocaleString()}</time></dd></div>
            <div><dt className="text-muted">Last updated</dt><dd className="mt-1"><time dateTime={submission.updated_at}>{new Date(submission.updated_at).toLocaleString()}</time></dd></div>
          </dl>
          {submission.media_asset && (
            <section className="border-b py-6" aria-labelledby="source-clip">
              <h2 id="source-clip">Source clip</h2>
              {submission.media_asset.status === "READY" && (
                <MediaPlayer key={`${userId}:${submission.media_asset.id}`} assetId={submission.media_asset.id} userId={user.data.id} />
              )}
              <p className="mt-2 break-all text-sm">{submission.media_asset.original_filename ?? "Video clip"}</p>
              <p className="mt-1 text-sm text-muted">{submission.media_asset.mime_type}{submission.media_asset.size_bytes !== null ? ` / ${(submission.media_asset.size_bytes / (1024 * 1024)).toFixed(1)} MB` : ""}</p>
            </section>
          )}
          {submission.status === "FAILED" && <Message tone="error" className="mt-6">Processing failed. This submission cannot accept another upload.</Message>}
          <ReviewPanel submissionId={submission.id} submissionStatus={submission.status} coachId={submission.coach_id} user={user.data} />
          <ChatPanel conversationId={submission.conversation_id} userId={user.data.id} coachName={submission.coach_name} />
          {submission.member_id === userId && user.data.role === "MEMBER" && (
            <div className="mt-6">
              <MediaUploader key={submission.id} submissionId={submission.id} disabled={submission.status !== "DRAFT" || submission.media_asset !== null} />
            </div>
          )}
        </>
      )}
    </>
  );
}