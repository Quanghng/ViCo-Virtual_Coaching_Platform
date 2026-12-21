"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";

import { MediaUploader } from "@/app/upload/_components/MediaUploader";
import { ChatPanel } from "@/app/submissions/_components/ChatPanel";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { ReviewPanel } from "@/app/submissions/_components/ReviewPanel";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { submissionErrorMessage, submissionStatusLabels, useSubmission } from "@/lib/hooks/useSubmissions";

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
        <button type="button" aria-label="Refresh submission" title="Refresh submission" disabled={query.isFetching} onClick={() => void query.refetch()} className="rounded border p-2 disabled:opacity-50"><RefreshCw size={18} aria-hidden="true" /></button>
      </div>
      {query.isPending && <p role="status">Loading submission...</p>}
      {query.isError && <p role="alert" className="text-red-600">{submissionErrorMessage(query.error)}</p>}
      {submission && !query.isError && (
        <>
          <header className="mb-6">
            <h1 className="wrap-break-word text-2xl font-semibold">{submission.title}</h1>
            <p role="status" className="mt-2 font-medium">{submissionStatusLabels[submission.status]}</p>
          </header>
          <dl className="grid gap-4 border-y py-6 text-sm sm:grid-cols-2">
            <div className="min-w-0"><dt className="text-gray-500">Trainer</dt><dd className="mt-1 wrap-break-word">{submission.trainer_name ?? "Unnamed trainer"}</dd></div>
            <div className="min-w-0"><dt className="text-gray-500">Client</dt><dd className="mt-1 wrap-break-word">{submission.client_name ?? "Unnamed client"}</dd></div>
            <div><dt className="text-gray-500">Submitted</dt><dd className="mt-1"><time dateTime={submission.created_at}>{new Date(submission.created_at).toLocaleString()}</time></dd></div>
            <div><dt className="text-gray-500">Last updated</dt><dd className="mt-1"><time dateTime={submission.updated_at}>{new Date(submission.updated_at).toLocaleString()}</time></dd></div>
          </dl>
          {submission.media_asset && (
            <section className="border-b py-6" aria-labelledby="source-clip">
              <h2 id="source-clip" className="text-lg font-medium">Source clip</h2>
              {submission.media_asset.status === "READY" && (
                <MediaPlayer key={`${userId}:${submission.media_asset.id}`} assetId={submission.media_asset.id} userId={user.data.id} />
              )}
              <p className="mt-2 break-all text-sm">{submission.media_asset.original_filename ?? "Video clip"}</p>
              <p className="mt-1 text-sm text-gray-500">{submission.media_asset.mime_type}{submission.media_asset.size_bytes !== null ? ` / ${(submission.media_asset.size_bytes / (1024 * 1024)).toFixed(1)} MB` : ""}</p>
            </section>
          )}
          {submission.status === "FAILED" && <p role="alert" className="mt-6 text-red-600">Processing failed. This submission cannot accept another upload.</p>}
          <ReviewPanel submissionId={submission.id} submissionStatus={submission.status} trainerId={submission.trainer_id} user={user.data} />
          <ChatPanel conversationId={submission.conversation_id} userId={user.data.id} />
          {submission.client_id === userId && user.data.role === "CLIENT" && (
            <div className="mt-6">
              <MediaUploader key={submission.id} submissionId={submission.id} disabled={submission.status !== "DRAFT" || submission.media_asset !== null} />
            </div>
          )}
        </>
      )}
    </>
  );
}