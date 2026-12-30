"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BadgeCheck, Bell, CircleAlert, CircleCheck, Hand, MessageCircle, MessageSquare, NotebookPen, Reply, Undo2, UserCheck, UserPlus, Video, X, type LucideIcon } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import type { Notification, NotificationType } from "@/lib/api/types";
import { useMarkNotificationsRead, useNotifications } from "@/lib/hooks/useNotifications";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";
import { timeAgo } from "@/lib/timeAgo";

const TOAST_MS = 6_000;

const kinds: Record<NotificationType, { icon: LucideIcon; text: (name: string) => string }> = {
  MESSAGE: { icon: MessageCircle, text: (name) => `${name} sent you a message` },
  CLIP_READY: { icon: CircleCheck, text: () => "Your clip is ready to watch" },
  CLIP_FAILED: { icon: CircleAlert, text: () => "Your clip could not be prepared" },
  CLIP_RECEIVED: { icon: Video, text: (name) => `${name} sent you a clip` },
  CLIP_CLAIMED: { icon: Hand, text: (name) => `${name} picked your clip` },
  CLIP_RELEASED: { icon: Undo2, text: (name) => `${name} gave your clip back` },
  REVIEW_SUBMITTED: { icon: NotebookPen, text: (name) => `Feedback from ${name} is ready` },
  REVIEW_UPDATED: { icon: NotebookPen, text: (name) => `${name} updated their feedback` },
  COACH_APPROVED: { icon: UserCheck, text: () => "You are approved. Members can now send you clips" },
  COACH_VERIFIED: { icon: BadgeCheck, text: () => "You now have the Verified badge" },
  CLIP_COMMENTED: { icon: MessageSquare, text: (name) => `${name} commented on your clip` },
  COMMENT_REPLIED: { icon: Reply, text: (name) => `${name} replied to your comment` },
  NEW_FOLLOWER: { icon: UserPlus, text: (name) => `${name} follows you now` },
};

function hrefOf({ type, submission_id, actor_id }: Notification) {
  if (type === "NEW_FOLLOWER") return `/people/${actor_id}`;
  // Comments are on the clip's page in the feed, which is open to everyone.
  if (type === "CLIP_COMMENTED" || type === "COMMENT_REPLIED") return `/feed/${submission_id}`;
  return submission_id ? `/submissions/${submission_id}` : "/profile";
}

function Entry({ item, onOpen }: { item: Notification; onOpen: () => void }) {
  const { icon: Icon, text } = kinds[item.type];
  return (
    <Link href={hrefOf(item)} onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 rounded-lg p-3 transition-colors hover:bg-panel">
      <span className={`grid size-9 shrink-0 place-items-center rounded-full ${item.type === "CLIP_FAILED" ? "bg-panel text-danger" : item.is_read ? "bg-panel text-muted" : "bg-selected text-accent"}`}>
        <Icon size={18} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block wrap-break-word ${item.is_read ? "" : "font-semibold"}`}>{text(item.actor_name ?? "Someone")}</span>
        {item.submission_title && <span className="line-clamp-2 text-sm wrap-break-word"><span className="text-muted">Submission:</span> {item.submission_title}</span>}
        <time dateTime={`${item.created_at}Z`} className="block text-sm text-muted">{timeAgo(item.created_at)}</time>
      </span>
      {!item.is_read && <span className="mt-2 size-2 shrink-0 rounded-full bg-accent"><span className="sr-only">Unread</span></span>}
    </Link>
  );
}

/** Shows what arrives after it mounts, one at a time. */
function Toast({ items, onOpen }: { items: Notification[]; onOpen: (item: Notification) => void }) {
  const [seenUntil, setSeenUntil] = useState(items[0]?.created_at ?? "");
  const [held, setHeld] = useState(false);
  const item = items.find((candidate) => !candidate.is_read && candidate.created_at > seenUntil);
  const shownAt = item?.created_at;

  useEffect(() => {
    if (!shownAt || held) return;
    const timer = setTimeout(() => setSeenUntil(shownAt), TOAST_MS);
    return () => clearTimeout(timer);
  }, [shownAt, held]);

  if (!item) return null;
  function dismiss() {
    setSeenUntil(item!.created_at);
    setHeld(false);
  }
  return (
    <div
      key={item.id}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="flex items-start gap-1 rounded-xl border border-control bg-background p-1 transition duration-300 starting:-translate-y-3 starting:opacity-0"
    >
      <Entry item={item} onOpen={() => { dismiss(); onOpen(item); }} />
      <button type="button" aria-label="Dismiss" title="Dismiss" onClick={dismiss} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-muted hover:bg-panel"><X size={18} aria-hidden="true" /></button>
    </div>
  );
}

/** The bell, its list and the toast. Also holds the tab's live stream, as it is on every signed-in page. */
export function Notifications({ userId }: { userId: string }) {
  useRealtimeEvents();
  const pathname = usePathname();
  const query = useNotifications(userId);
  const { mutate: markRead } = useMarkNotificationsRead(userId);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const items = query.data ?? [];
  const unread = items.filter((item) => !item.is_read);
  const isHere = (item: Notification) => !!item.submission_id && pathname === hrefOf(item);
  const readHere = unread.filter(isHere).map((item) => item.id).join();

  // Being on the submission is reading it. A tab in the background waits for its refetch on focus.
  useEffect(() => {
    if (readHere && document.visibilityState === "visible") markRead(readHere.split(","));
  }, [readHere, query.dataUpdatedAt, markRead]);

  function openItem(item: Notification) {
    if (!item.is_read) markRead([item.id]);
  }

  return (
    <>
      <button
        type="button"
        popoverTarget="notifications"
        aria-label={unread.length ? `Notifications, ${unread.length} unread` : "Notifications"}
        title="Notifications"
        className="relative -mx-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full transition-colors hover:bg-panel sm:mx-0"
      >
        <Bell size={20} aria-hidden="true" />
        {unread.length > 0 && (
          <span aria-hidden="true" className="absolute top-0.5 right-0 grid h-5 min-w-5 place-items-center rounded-full border-2 border-background bg-accent px-1 text-xs leading-none font-bold text-on-accent">
            {unread.length > 9 ? "9+" : unread.length}
          </span>
        )}
      </button>
      <div
        ref={panel}
        id="notifications"
        popover="auto"
        role="dialog"
        aria-labelledby="notifications-title"
        onToggle={(event) => setOpen(event.newState === "open")}
        className="absolute inset-auto top-18 right-4 max-h-[75dvh] w-[calc(100vw-2rem)] max-w-96 overflow-y-auto rounded-xl border border-control bg-background p-2 text-foreground transition duration-200 sm:right-[max(2rem,calc(50vw-46rem))] starting:open:-translate-y-2 starting:open:opacity-0"
      >
        <div className="flex min-h-11 items-center justify-between gap-3 pl-3">
          <h2 id="notifications-title">Notifications</h2>
          {unread.length > 0 && <button type="button" onClick={() => markRead(unread.map((item) => item.id))} className="min-h-11 cursor-pointer rounded-lg px-3 text-sm font-medium underline-offset-4 hover:underline">Mark all as read</button>}
        </div>
        {query.isPending && <p className="p-3 text-muted">Loading notifications...</p>}
        {query.isError && (
          <div className="space-y-3 p-3">
            <Message tone="error" className="text-sm">Could not load your notifications.</Message>
            <Button disabled={query.isFetching} onClick={() => void query.refetch()}>Try again</Button>
          </div>
        )}
        {query.data?.length === 0 && <p className="p-3 pb-4 text-muted">Nothing yet. Messages, feedback, comments and news about your clips will show up here.</p>}
        <ul>
          {items.map((item) => <li key={item.id} className="flex"><Entry item={item} onOpen={() => { panel.current?.hidePopover(); openItem(item); }} /></li>)}
        </ul>
      </div>
      {/* Always present, so screen readers announce what is added to it. */}
      <div aria-live="polite" className="fixed inset-x-4 top-18 z-50 sm:right-[max(2rem,calc(50vw-46rem))] sm:left-auto sm:w-96">
        {/* Remounts when the list closes, so what was in the list is not shown again. */}
        {query.data && !open && <Toast items={items.filter((item) => !isHere(item))} onOpen={openItem} />}
      </div>
    </>
  );
}
