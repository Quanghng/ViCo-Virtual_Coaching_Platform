"use client";

import Link from "next/link";
import { useState } from "react";
import { Lock } from "lucide-react";

import { focusVideo, Poster } from "@/app/feed/_components/ClipList";
import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import type { FeedItem } from "@/lib/api/types";
import { progressErrorMessage, usePinProgress, useProgress } from "@/lib/hooks/useProgress";

function PinnedClip({ label, item, userId }: { label: string; item: FeedItem; userId: string }) {
  const [playing, setPlaying] = useState(false);
  return (
    <li className="min-w-0">
      <h3 className="mb-3 text-lg font-semibold">{label}, <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}</time></h3>
      {playing
        ? <MediaPlayer ref={focusVideo} assetId={item.media_asset_id} userId={userId} autoPlay />
        : <Poster item={item} onPlay={() => setPlaying(true)} />}
      <p className="mt-3 wrap-break-word"><Link href={`/feed/${item.submission_id}`} className="font-semibold underline underline-offset-4 hover:text-accent">{item.title}</Link></p>
      {!item.is_public && <p className="mt-1 flex items-center gap-2 font-semibold"><Lock size={18} aria-hidden="true" className="shrink-0" />Private, so only you see this pair</p>}
    </li>
  );
}

/** Two clips a member pinned to show progress. `onChoose` starts choosing them, on their own profile only. */
export function BeforeAfter({ personId, userId, onChoose }: { personId: string; userId: string; onChoose?: () => void }) {
  const query = useProgress(userId, personId);
  const unpin = usePinProgress(userId);
  const pair = query.data ?? [];
  if (!query.isError && !pair.length && (!onChoose || query.isPending)) return null;
  return (
    <section aria-labelledby="progress">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 id="progress" className="text-2xl sm:text-3xl">Before and after</h2>
        {onChoose && !query.isError && (
          <div className="flex flex-wrap gap-3">
            <Button onClick={onChoose}>{pair.length ? "Change clips" : "Choose two clips"}</Button>
            {pair.length > 0 && <Button disabled={unpin.isPending} onClick={() => unpin.mutate(null)}>Unpin</Button>}
          </div>
        )}
      </div>
      {query.isError && <Message tone="error">{progressErrorMessage(query.error)}</Message>}
      {unpin.isError && <Message tone="error" className="mb-4 text-sm">{progressErrorMessage(unpin.error)}</Message>}
      {!query.isError && (pair.length
        ? (
          <ul className="grid gap-8 sm:grid-cols-2">
            {pair.map((item, index) => <PinnedClip key={item.submission_id} label={index ? "After" : "Before"} item={item} userId={userId} />)}
          </ul>
        )
        : <p className="max-w-xl text-muted">Pin two of your public clips side by side to show your progress.</p>)}
    </section>
  );
}

export interface Choice {
  before?: FeedItem;
  after?: FeedItem;
}

/** The two buttons under a clip while its member chooses the pair. */
export function ChoiceButtons({ item, choice, onChange }: { item: FeedItem; choice: Choice; onChange: (choice: Choice) => void }) {
  if (!item.is_public) return <p className="mt-2 text-sm text-muted">Private clips cannot be pinned.</p>;
  return (
    <div className="mt-2 flex gap-3">
      {(["before", "after"] as const).map((side) => {
        const other = side === "before" ? "after" : "before";
        const label = side === "before" ? "Before" : "After";
        const chosen = choice[side]?.submission_id === item.submission_id;
        return (
          <Button
            key={side}
            variant={chosen ? "primary" : "secondary"}
            aria-label={`${label}: ${item.title}`}
            aria-pressed={chosen}
            onClick={() => onChange({ [side]: chosen ? undefined : item, [other]: choice[other]?.submission_id === item.submission_id ? undefined : choice[other] })}
          >
            {label}
          </Button>
        );
      })}
    </div>
  );
}

/** Stays in sight while the member goes through their clips. */
export function ChoiceBar({ choice, userId, onDone }: { choice: Choice; userId: string; onDone: () => void }) {
  const pin = usePinProgress(userId);
  const { before, after } = choice;
  return (
    <div role="group" aria-label="Before and after" className="sticky bottom-4 z-10 mt-8 space-y-3 rounded-xl border border-control bg-background p-4">
      <p role="status" className="wrap-break-word">Before: <strong>{before?.title ?? "not chosen"}</strong>. After: <strong>{after?.title ?? "not chosen"}</strong>.</p>
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" disabled={!before || !after || pin.isPending} onClick={() => pin.mutate({ before_id: before!.submission_id, after_id: after!.submission_id }, { onSuccess: onDone })}>{pin.isPending ? "Saving..." : "Pin both"}</Button>
        <Button disabled={pin.isPending} onClick={onDone}>Cancel</Button>
      </div>
      {pin.isError && <Message tone="error" className="text-sm">{progressErrorMessage(pin.error)}</Message>}
    </div>
  );
}
