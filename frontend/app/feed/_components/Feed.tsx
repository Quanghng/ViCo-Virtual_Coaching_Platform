"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Play, RefreshCw } from "lucide-react";

import { formatTime } from "@/app/submissions/_components/clipTime";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { Button, buttonClass } from "@/components/Button";
import { Message } from "@/components/Message";
import { Pager } from "@/components/Pager";
import type { FeedItem } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { claimErrorMessage, FEED_PAGE_SIZE, useClaimClip, useFeed } from "@/lib/hooks/useFeed";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";

// The play button disappears when it is used, so the video takes over the focus. Defined here to run once per video.
const focusVideo = (video: HTMLVideoElement | null) => video?.focus({ preventScroll: true });

function Poster({ item, onPlay }: { item: FeedItem; onPlay: () => void }) {
  return (
    <button type="button" aria-label={`Play ${item.title}`} onClick={onPlay} className="group relative -mx-4 block aspect-video w-[calc(100%+2rem)] cursor-pointer overflow-hidden bg-black sm:mx-0 sm:w-full sm:rounded-xl">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed URL that expires must not go through the image optimizer */}
      {item.thumbnail_url && <img src={item.thumbnail_url} alt="" className="size-full object-contain" />}
      <span className="absolute bottom-4 left-4 grid size-16 place-items-center rounded-full bg-accent text-on-accent transition-colors group-hover:bg-accent-hover">
        <Play size={28} aria-hidden="true" fill="currentColor" />
      </span>
      {item.duration_seconds !== null && <span className="absolute right-4 bottom-4 rounded-lg bg-black px-2 py-1 text-sm font-semibold text-white">{formatTime(item.duration_seconds)}</span>}
    </button>
  );
}

export function Feed() {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const [offset, setOffset] = useState(0);
  const [playing, setPlaying] = useState<string | null>(null);
  // Coaches come to pick a clip, so they start with the ones still waiting.
  const [waiting, setWaiting] = useState(true);
  const feed = useFeed(userId, user.data?.role === "COACH" && waiting, offset);
  const claim = useClaimClip(userId);
  const router = useRouter();

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link className="underline" href="/profile">Sign in</Link></p>;

  const { id, role } = user.data;
  return (
    <>
      <header className="mb-8">
        <div className="flex items-center gap-3">
          <h1 className="mr-auto">Feed</h1>
          {role === "MEMBER" && <Link href="/submissions" className={buttonClass("primary")}>Post a clip</Link>}
          <Button variant="icon" title="Refresh feed" aria-label="Refresh feed" onClick={() => void feed.refetch()} disabled={feed.isFetching}>
            <RefreshCw size={18} aria-hidden="true" />
          </Button>
        </div>
        <p className="mt-2 max-w-xl text-muted">
          {role === "COACH" ? "Clips from everyone on ViCo. Pick one that is waiting and it becomes yours to review." : "Clips from everyone on ViCo."}
        </p>
        {role === "COACH" && (
          <label className="mt-2 inline-flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-accent" checked={waiting} onChange={(event) => { setWaiting(event.target.checked); setPlaying(null); setOffset(0); }} />Only clips waiting for a coach
          </label>
        )}
      </header>

      {claim.isError && <Message tone="error" className="mb-6">{claimErrorMessage(claim.error)}</Message>}
      {feed.isPending && <p role="status">Loading feed...</p>}
      {feed.isError && <Message tone="error">{submissionErrorMessage(feed.error)}</Message>}
      {!feed.isError && feed.data?.length === 0 && (
        <Message tone="empty">
          {offset > 0 ? "No more clips." : role === "MEMBER" ? "No clips in the feed yet. Post one and it appears here when it is ready to play." : role === "COACH" && waiting ? "No clips are waiting for a coach right now." : "No clips in the feed yet."}
        </Message>
      )}
      {!feed.isError && !!feed.data?.length && (
        <ul className="grid gap-x-8 gap-y-12 lg:grid-cols-2">
          {feed.data.map((item) => (
            <li key={item.submission_id} className="min-w-0">
              {playing === item.submission_id
                ? <MediaPlayer ref={focusVideo} assetId={item.media_asset_id} userId={id} autoPlay />
                : <Poster item={item} onPlay={() => setPlaying(item.submission_id)} />}
              <div className="mt-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                  <h2 className="wrap-break-word text-2xl">{item.title}</h2>
                  <p className="mt-1 wrap-break-word text-muted">
                    From <span className="text-foreground">{item.member_id === id ? "you" : item.member_name ?? "Unnamed member"}</span>, <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time>
                  </p>
                  <p className="mt-1 wrap-break-word text-muted">
                    {!item.coach_id ? "Waiting for a coach" : <>{item.status === "REVIEWED" ? "Reviewed by" : "Picked by"} <span className="text-foreground">{item.coach_id === id ? "you" : item.coach_name ?? "Unnamed coach"}</span></>}
                  </p>
                </div>
                {(item.member_id === id || item.coach_id === id) && <Link href={`/submissions/${item.submission_id}`} aria-label={`Open ${item.title}`} className={buttonClass()}>Open</Link>}
                {role === "COACH" && !item.coach_id && (
                  <Button
                    aria-label={`Give feedback on ${item.title}`}
                    disabled={claim.isPending}
                    onClick={() => claim.mutate(item.submission_id, { onSuccess: (submission) => router.push(`/submissions/${submission.id}`) })}
                  >
                    {claim.isPending && claim.variables === item.submission_id ? "Picking..." : "Give feedback"}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager label="Feed pages" offset={offset} pageSize={FEED_PAGE_SIZE} count={feed.isError ? undefined : feed.data?.length} busy={feed.isFetching} onChange={(next) => { setPlaying(null); setOffset(next); }} />
    </>
  );
}
