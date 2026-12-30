"use client";

import Link from "next/link";
import { useState } from "react";
import { RefreshCw } from "lucide-react";

import { ClipList } from "@/app/feed/_components/ClipList";
import { Button, buttonClass } from "@/components/Button";
import type { Sport } from "@/lib/api/types";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useFeed } from "@/lib/hooks/useFeed";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";
import { sportLabels } from "@/lib/sports";

const checkbox = "inline-flex min-h-11 items-center gap-3";

/** `sport` comes from the address, so each sport has its own link. */
export function Feed({ sport }: { sport?: Sport }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  // Coaches come to pick a clip, so they start with the ones still waiting.
  const [waiting, setWaiting] = useState(true);
  const [following, setFollowing] = useState(false);
  // Other filters start on their first page.
  const filters = `${waiting} ${following} ${sport}`;
  const [page, setPage] = useState({ filters, offset: 0 });
  const offset = page.filters === filters ? page.offset : 0;
  const feed = useFeed(userId, { waiting: user.data?.role === "COACH" && waiting, following, sport, offset });

  if (user.isPending) return <p role="status">Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert">{submissionErrorMessage(user.error)} <Link className="underline" href="/profile">Sign in</Link></p>;

  const { role } = user.data;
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
        <nav aria-label="Sports" className="mt-4 flex flex-wrap gap-2">
          {([[undefined, "All sports"], ...Object.entries(sportLabels)] as [Sport | undefined, string][]).map(([value, label]) => (
            <Link key={label} href={value ? `/feed?sport=${value}` : "/feed"} aria-current={sport === value ? "page" : undefined} className="inline-flex min-h-11 items-center rounded-full border border-control px-4 font-medium hover:bg-panel aria-[current=page]:border-accent aria-[current=page]:bg-accent aria-[current=page]:text-on-accent">{label}</Link>
          ))}
        </nav>
        <div className="mt-2 flex flex-wrap gap-x-8">
          <label className={checkbox}><input type="checkbox" className="size-5 accent-accent" checked={following} onChange={(event) => setFollowing(event.target.checked)} />Following</label>
          {role === "COACH" && <label className={checkbox}><input type="checkbox" className="size-5 accent-accent" checked={waiting} onChange={(event) => setWaiting(event.target.checked)} />Only clips waiting for a coach</label>}
        </div>
      </header>

      <ClipList
        key={filters}
        user={user.data}
        feed={feed}
        offset={offset}
        onOffset={(next) => setPage({ filters, offset: next })}
        empty={following ? "No clips here from people you follow. Open someone's profile to follow them." : sport ? `No ${sportLabels[sport].toLowerCase()} clips here yet.` : role === "MEMBER" ? "No clips in the feed yet. Post one and it appears here when it is ready to play." : role === "COACH" && waiting ? "No clips are waiting for a coach right now." : "No clips in the feed yet."}
      />
    </>
  );
}
