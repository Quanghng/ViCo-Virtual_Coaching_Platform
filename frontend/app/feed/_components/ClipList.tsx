"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Lock, MessageSquare, NotebookPen, Play } from "lucide-react";

import { formatTime } from "@/app/submissions/_components/clipTime";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { Avatar } from "@/components/Avatar";
import { Button, buttonClass } from "@/components/Button";
import { HelpfulButton } from "@/components/HelpfulButton";
import { Message } from "@/components/Message";
import { Pager } from "@/components/Pager";
import { PersonLink } from "@/components/PersonLink";
import type { FeedItem, User } from "@/lib/api/types";
import { claimErrorMessage, FEED_PAGE_SIZE, useClaimClip, useVoteClip, type useFeed } from "@/lib/hooks/useFeed";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";
import { sportLabels } from "@/lib/sports";

// The play button disappears when it is used, so the video takes over the focus. Defined here to run once per video.
export const focusVideo = (video: HTMLVideoElement | null) => video?.focus({ preventScroll: true });

export function Poster({ item, onPlay }: { item: FeedItem; onPlay: () => void }) {
  return (
    <button type="button" aria-label={`Play ${item.title}`} onClick={onPlay} className="group relative -mx-4 block aspect-video w-[calc(100%+2rem)] cursor-pointer overflow-hidden bg-black sm:mx-0 sm:w-full sm:rounded-xl">
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed URL that expires must not go through the image optimizer */}
      {item.thumbnail_url && <img src={item.thumbnail_url} alt="" className="size-full object-contain" />}
      <span className="absolute bottom-4 left-4 grid size-16 place-items-center rounded-full bg-mark text-mark-edge transition-colors group-hover:bg-white">
        <Play size={28} aria-hidden="true" fill="currentColor" />
      </span>
      {item.duration_seconds !== null && <span className="absolute right-4 bottom-4 rounded-lg bg-black px-2 py-1 text-sm font-semibold text-white">{formatTime(item.duration_seconds)}</span>}
    </button>
  );
}

/** `alone` is the clip's own page, where the comments and the review are already below it. `player` replaces the poster. */
export function ClipCard({ item, user: { id, role }, claim, playing, onPlay, alone = false, player }: { item: FeedItem; user: User; claim: ReturnType<typeof useClaimClip>; playing: boolean; onPlay: () => void; alone?: boolean; player?: ReactNode }) {
  const router = useRouter();
  const vote = useVoteClip(id, item.submission_id);
  const Title = alone ? "h1" : "h2";
  const comments = item.comment_count === 1 ? "1 comment" : `${item.comment_count || "No"} comments`;
  return (
    <>
      {player ?? (playing
        ? <MediaPlayer ref={focusVideo} assetId={item.media_asset_id} userId={id} autoPlay />
        : <Poster item={item} onPlay={onPlay} />)}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 gap-3">
          <Avatar name={item.member_name ?? "Unnamed member"} url={item.member_avatar_url} />
          <div className="min-w-0">
            <Title className="wrap-break-word text-2xl">{item.title}</Title>
            <p className="mt-1 wrap-break-word text-muted">
              From <PersonLink id={item.member_id}>{item.member_id === id ? "you" : item.member_name ?? "Unnamed member"}</PersonLink>, <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time>
            </p>
            <p className="mt-1 wrap-break-word text-muted">
              {!item.coach_id ? "Waiting for a coach" : <>{item.status === "REVIEWED" ? "Reviewed by" : "Picked by"} <PersonLink id={item.coach_id}>{item.coach_id === id ? "you" : item.coach_name ?? "Unnamed coach"}</PersonLink></>}
            </p>
            {!item.is_public && <p className="mt-1 flex items-center gap-2 font-semibold"><Lock size={18} aria-hidden="true" className="shrink-0" />Private, not shown to others here</p>}
          </div>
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
      <div className="mt-2 -ml-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <HelpfulButton count={item.helpful_count} on={item.is_helpful} of={item.title} disabled={vote.isPending} onChange={(on) => vote.mutate(on)} />
        {!alone && (
          <Link href={`/feed/${item.submission_id}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-medium hover:bg-panel">
            <MessageSquare size={18} aria-hidden="true" />{comments}<span className="sr-only"> on {item.title}</span>
          </Link>
        )}
        {!alone && item.is_review_public && (
          <Link href={`/feed/${item.submission_id}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 font-medium hover:bg-panel">
            <NotebookPen size={18} aria-hidden="true" />Read the review<span className="sr-only"> of {item.title}</span>
          </Link>
        )}
        {item.sport && <Link href={`/feed?sport=${item.sport}`} className="ml-auto inline-flex min-h-11 items-center rounded-full border border-control px-4 text-sm font-medium hover:bg-panel">{sportLabels[item.sport]}</Link>}
      </div>
      {vote.isError && <Message tone="error" className="text-sm">{submissionErrorMessage(vote.error)}</Message>}
    </>
  );
}

/** One page of clips to play and, for coaches, to pick. `empty` shows when there are none at all, `extra` under each clip. */
export function ClipList({ user, feed, offset, onOffset, empty, extra }: { user: User; feed: ReturnType<typeof useFeed>; offset: number; onOffset: (offset: number) => void; empty: ReactNode; extra?: (item: FeedItem) => ReactNode }) {
  const [playing, setPlaying] = useState<string | null>(null);
  const claim = useClaimClip(user.id);

  return (
    <>
      {claim.isError && <Message tone="error" className="mb-6">{claimErrorMessage(claim.error)}</Message>}
      {feed.isPending && <p role="status">Loading clips...</p>}
      {feed.isError && <Message tone="error">{submissionErrorMessage(feed.error)}</Message>}
      {!feed.isError && feed.data?.length === 0 && <Message tone="empty">{offset > 0 ? "No more clips." : empty}</Message>}
      {!feed.isError && !!feed.data?.length && (
        <ul className="grid gap-x-8 gap-y-12 lg:grid-cols-2">
          {feed.data.map((item) => (
            <li key={item.submission_id} className="min-w-0">
              <ClipCard item={item} user={user} claim={claim} playing={playing === item.submission_id} onPlay={() => setPlaying(item.submission_id)} />
              {extra?.(item)}
            </li>
          ))}
        </ul>
      )}
      <Pager label="Clip pages" offset={offset} pageSize={FEED_PAGE_SIZE} count={feed.isError ? undefined : feed.data?.length} busy={feed.isFetching} onChange={(next) => { setPlaying(null); onOffset(next); }} />
    </>
  );
}
