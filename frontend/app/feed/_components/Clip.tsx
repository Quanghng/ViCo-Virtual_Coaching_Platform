"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";

import { ClipCard } from "@/app/feed/_components/ClipList";
import { Comments } from "@/app/feed/_components/Comments";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { ReviewText } from "@/app/submissions/_components/ReviewPanel";
import { Timeline } from "@/app/submissions/_components/Timeline";
import { Message } from "@/components/Message";
import { commentErrorMessage } from "@/lib/hooks/useComments";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { claimErrorMessage, useClaimClip, useClip } from "@/lib/hooks/useFeed";
import { reviewErrorMessage, useReview } from "@/lib/hooks/useReview";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";

/** One feed clip with its comments, and its review when the member shares it. */
export function Clip({ submissionId }: { submissionId: string }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const clip = useClip(userId, submissionId);
  const claim = useClaimClip(userId);
  const [playing, setPlaying] = useState(false);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const shared = !!clip.data?.is_review_public && !clip.isError;
  const review = useReview(shared ? userId : undefined, submissionId);

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link className="underline" href="/profile">Sign in</Link></p>;

  return (
    <>
      <div className="mb-4">
        <Link href="/feed" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline"><ArrowLeft size={18} aria-hidden="true" />Feed</Link>
      </div>
      {claim.isError && <Message tone="error" className="mb-6">{claimErrorMessage(claim.error)}</Message>}
      {clip.isPending && <p role="status">Loading clip...</p>}
      {clip.isError && <Message tone="error">{commentErrorMessage(clip.error)}</Message>}
      {clip.data && !clip.isError && (
        <div className="space-y-10">
          <div>
            <ClipCard
              item={clip.data}
              user={user.data}
              claim={claim}
              playing={playing}
              onPlay={() => setPlaying(true)}
              alone
              // The notes need the video from the start, so there is no poster to press first.
              player={shared && (
                <MediaPlayer ref={setVideo} assetId={clip.data.media_asset_id} userId={user.data.id}>
                  <Timeline video={video} times={review.data?.annotations.map((note) => note.timestamp_seconds) ?? []} />
                </MediaPlayer>
              ) || undefined}
            />
          </div>
          {shared && (
            <section aria-labelledby="review">
              <h2 id="review">Review</h2>
              {review.isPending && <p role="status">Loading review...</p>}
              {review.isError && <Message tone="error">{reviewErrorMessage(review.error)}</Message>}
              {review.data === null && <p className="text-muted">This review is no longer shared.</p>}
              {review.data && !review.isError && <ReviewText review={review.data} coachName={clip.data.coach_name} video={video} />}
            </section>
          )}
          <Comments clip={clip.data} user={user.data} />
        </div>
      )}
    </>
  );
}
