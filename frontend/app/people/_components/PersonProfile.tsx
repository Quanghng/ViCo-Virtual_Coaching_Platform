"use client";

import Link from "next/link";
import { useState } from "react";
import { BadgeCheck } from "lucide-react";

import { ClipList } from "@/app/feed/_components/ClipList";
import { BeforeAfter, ChoiceBar, ChoiceButtons, type Choice } from "@/app/people/_components/BeforeAfter";
import { ThanksSection } from "@/app/people/_components/Thanks";
import { Avatar } from "@/components/Avatar";
import { Button, buttonClass } from "@/components/Button";
import { Message } from "@/components/Message";
import type { Person, User } from "@/lib/api/types";
import { roleLabels, useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useFeed } from "@/lib/hooks/useFeed";
import { personErrorMessage, useFollow, usePerson } from "@/lib/hooks/usePerson";
import { submissionErrorMessage } from "@/lib/hooks/useSubmissions";

const page = "mx-auto w-full max-w-screen-2xl px-4 sm:px-8";

function numbersOf({ role, numbers }: Person): [number, string][] {
  if (!numbers) return [];
  const { reviews, people_helped, clips_posted } = numbers;
  if (role === "COACH") return [[reviews, reviews === 1 ? "review given" : "reviews given"], [people_helped ?? 0, people_helped === 1 ? "person helped" : "people helped"]];
  return [[clips_posted ?? 0, clips_posted === 1 ? "clip posted" : "clips posted"], [reviews, reviews === 1 ? "review received" : "reviews received"]];
}

/** Half a badminton court seen from above, in the empty right side of the header. */
function Court() {
  return (
    <svg viewBox="0 0 550 610" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-y-0 right-0 hidden h-full w-2/5 lg:block">
      <path d="M2 0V610M232 46V564M2 46H550M2 564H550M232 305H550" vectorEffect="non-scaling-stroke" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="4" />
    </svg>
  );
}

function ProfileHeader({ person, name, user }: { person: Person; name: string; user: User }) {
  const isCoach = person.role === "COACH";
  const about = isCoach ? person.bio : person.goals;
  const numbers = numbersOf(person);
  const follow = useFollow(user.id, person.id);
  return (
    <header className="relative overflow-hidden banner">
      <Court />
      <div className={`relative ${page} pt-8 pb-8 sm:pt-14`}>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-5">
          <Avatar name={name} url={person.avatar_url} className="size-18 bg-mark text-2xl font-bold text-mark-edge font-stretch-expanded sm:size-34 sm:text-5xl" />
          <div className="min-w-0 flex-1 basis-44">
            <h1 className="wrap-break-word text-3xl font-extrabold sm:text-6xl">{name}</h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 wrap-break-word sm:mt-3 sm:text-lg">
              <span className="min-w-0">{[roleLabels[person.role], isCoach ? person.specialization : person.level].filter(Boolean).join(", ")}</span>
              <span>Joined <time dateTime={person.joined_at}>{new Date(person.joined_at).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</time></span>
              {person.is_verified && <span className="inline-flex items-center gap-1.5 font-semibold"><BadgeCheck size={20} aria-hidden="true" className="shrink-0 text-mark" />Verified</span>}
            </p>
          </div>
          {person.id === user.id && <Link href="/profile" className={buttonClass("secondary", "min-h-12")}>{isCoach ? "Edit profile" : "Account"}</Link>}
          {person.id !== user.id && <Button className="min-h-12 max-sm:w-full" disabled={follow.isPending} onClick={() => follow.mutate(!person.is_following)}>{person.is_following ? "Unfollow" : "Follow"}</Button>}
          {isCoach && user.role === "MEMBER" && <Link href={`/submissions?coach=${person.id}`} className={buttonClass("highlight", "min-h-12 max-sm:w-full")}>Send a clip</Link>}
        </div>
        {follow.isError && <p role="alert" className="mt-4 font-semibold">{personErrorMessage(follow.error)}</p>}
        {(about || numbers.length > 0) && (
          <div className="mt-8 flex flex-wrap items-end justify-between gap-x-12 gap-y-8">
            {about && (
              <div className="min-w-0 max-w-xl">
                <h2 className="text-sm font-semibold font-stretch-normal">{isCoach ? "About" : "Working on"}</h2>
                <p className="mt-1 whitespace-pre-wrap wrap-break-word sm:text-lg">{about}</p>
              </div>
            )}
            {numbers.length > 0 && (
              <ul className="flex gap-10 sm:gap-14 lg:ml-auto">
                {numbers.map(([count, label]) => (
                  <li key={label}><span className="block text-3xl leading-none font-bold font-stretch-expanded sm:text-5xl">{count}</span> <span className="mt-2 block text-sm">{label}</span></li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div aria-hidden="true" className="relative ruler" />
    </header>
  );
}

export function PersonProfile({ personId }: { personId: string }) {
  const user = useCurrentUser();
  const userId = user.isError ? undefined : user.data?.id;
  const query = usePerson(userId, personId);
  const [offset, setOffset] = useState(0);
  // The two clips being chosen, null when not choosing.
  const [choice, setChoice] = useState<Choice | null>(null);
  const feed = useFeed(query.data && !query.isError ? userId : undefined, { personId, offset });

  if (user.isPending) return <p role="status" className={`${page} py-8`}>Loading account...</p>;
  if (user.isError || !user.data) return <p role="alert" className={`${page} py-8`}>{submissionErrorMessage(user.error)} <Link className="underline" href="/profile">Sign in</Link></p>;
  if (query.isPending) return <p role="status" className={`${page} py-8`}>Loading profile...</p>;
  if (query.isError) return <div className={`${page} py-8`}><Message tone="error">{personErrorMessage(query.error)}</Message></div>;

  const person = query.data;
  const isCoach = person.role === "COACH";
  const isOwn = person.id === userId;
  const name = person.full_name ?? (isCoach ? "Unnamed coach" : "Unnamed member");
  return (
    <>
      <ProfileHeader person={person} name={name} user={user.data} />
      <div className={`${page} space-y-14 py-10`}>
        {isCoach && !person.is_approved && <Message tone="empty">Only you see this page until an administrator approves your account.</Message>}
        {!isCoach && <BeforeAfter personId={person.id} userId={user.data.id} onChoose={isOwn && !choice ? () => setChoice({}) : undefined} />}
        <section aria-labelledby="clips">
          <h2 id="clips" className="wrap-break-word text-2xl sm:text-3xl">{isOwn ? (isCoach ? "Clips you reviewed" : "Your clips") : isCoach ? `Clips ${name} reviewed` : `Clips from ${name}`}</h2>
          <p className="mt-2 mb-8 max-w-xl text-muted">
            {isCoach ? "Only clips that people keep public are shown. Shared reviews come first; the other feedback stays private." : isOwn ? "Everyone on ViCo sees the public ones. Clips you sent straight to a coach are under Submissions." : "Clips posted to the feed."}
          </p>
          <ClipList
            user={user.data}
            feed={feed}
            offset={offset}
            onOffset={setOffset}
            empty={isOwn ? (isCoach ? "No public reviews yet. Clips you review from the feed appear here." : "No clips yet. Post one to the feed and it appears here when it is ready to play.") : isCoach ? "No public reviews yet." : "No public clips yet."}
            extra={choice ? (item) => <ChoiceButtons item={item} choice={choice} onChange={setChoice} /> : undefined}
          />
          {choice && <ChoiceBar choice={choice} userId={user.data.id} onDone={() => setChoice(null)} />}
        </section>
        {isCoach && <ThanksSection coach={person} name={name} user={user.data} />}
      </div>
    </>
  );
}
