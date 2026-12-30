"use client";

import { useState, type FormEvent } from "react";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { Pager } from "@/components/Pager";
import { PersonLink } from "@/components/PersonLink";
import type { Person, User } from "@/lib/api/types";
import { THANKS_MAX_LENGTH, THANKS_PAGE_SIZE, thanksErrorMessage, useDeleteThanks, useThank, useThanks } from "@/lib/hooks/useThanks";
import { timeAgo } from "@/lib/timeAgo";

function ThanksForm({ coach, name, user }: { coach: Person; name: string; user: User }) {
  const thank = useThank(user.id, coach.id);
  const [content, setContent] = useState("");

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (content.trim() && !thank.isPending) thank.mutate(content.trim());
  }

  return (
    <form onSubmit={send} className="max-w-xl space-y-3">
      <div>
        <label htmlFor="thanks" className="mb-1 block text-sm font-medium">Thank {name}</label>
        <textarea id="thanks" aria-describedby="thanks-hint" value={content} onChange={(event) => setContent(event.target.value)} maxLength={THANKS_MAX_LENGTH} rows={2} className="block w-full field" />
        <p id="thanks-hint" className="mt-1 text-sm text-muted">Everyone signed in sees it here with your name. Up to {THANKS_MAX_LENGTH} characters.</p>
      </div>
      <Button variant="primary" type="submit" disabled={thank.isPending || !content.trim()}>{thank.isPending ? "Sending..." : "Say thanks"}</Button>
      {thank.isError && <Message tone="error" className="text-sm">{thanksErrorMessage(thank.error)}</Message>}
    </form>
  );
}

/** What members wrote on a coach's profile. Those the coach gave feedback to can add theirs. */
export function ThanksSection({ coach, name, user }: { coach: Person; name: string; user: User }) {
  const [offset, setOffset] = useState(0);
  const [confirming, setConfirming] = useState<string | null>(null);
  const query = useThanks(user.id, coach.id, offset);
  const remove = useDeleteThanks(user.id, coach.id);
  const items = query.isError ? undefined : query.data;
  // The viewer's own is always the first of the first page.
  const canWrite = coach.can_thank && offset === 0 && items && items[0]?.author_id !== user.id;
  // Hidden for convenience only: the backend decides who may delete.
  const canDelete = (authorId: string) => [authorId, coach.id].includes(user.id) || user.role === "ADMIN";

  return (
    <section aria-labelledby="thanks-title" className="space-y-6">
      <h2 id="thanks-title" className="text-2xl sm:text-3xl">Thanks</h2>
      {canWrite && <ThanksForm coach={coach} name={name} user={user} />}
      {query.isPending && <p role="status">Loading thanks...</p>}
      {query.isError && <Message tone="error">{thanksErrorMessage(query.error)}</Message>}
      {items?.length === 0 && <p className="text-muted">{offset > 0 ? "No more thanks." : "No thanks yet. Members can write one after they get feedback."}</p>}
      {remove.isError && <Message tone="error" className="text-sm">{thanksErrorMessage(remove.error)}</Message>}
      {!!items?.length && (
        <ul className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
          {items.map((item) => {
            const author = item.author_name ?? "Unnamed member";
            return (
              <li key={item.author_id} className="flex gap-3">
                <Avatar name={author} url={item.author_avatar_url} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 wrap-break-word">
                    <PersonLink id={item.author_id}>{author}</PersonLink>
                    <time dateTime={`${item.created_at}Z`} className="text-sm text-muted">{timeAgo(item.created_at)}</time>
                  </p>
                  <p className="mt-1 whitespace-pre-wrap wrap-break-word">{item.content}</p>
                  {canDelete(item.author_id) && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {confirming === item.author_id
                        ? <>
                            <Button autoFocus disabled={remove.isPending} onClick={() => remove.mutate(item.author_id, { onSettled: () => setConfirming(null) })}>Yes, delete it</Button>
                            <Button disabled={remove.isPending} onClick={() => setConfirming(null)}>Keep it</Button>
                          </>
                        : <Button onClick={() => setConfirming(item.author_id)}>Delete<span className="sr-only"> thank-you from {author}</span></Button>}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Pager label="Thanks pages" offset={offset} pageSize={THANKS_PAGE_SIZE} count={items?.length} busy={query.isFetching} onChange={setOffset} />
    </section>
  );
}
