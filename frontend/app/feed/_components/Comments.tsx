"use client";

import { useState, type FormEvent } from "react";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { HelpfulButton } from "@/components/HelpfulButton";
import { Message } from "@/components/Message";
import { Pager } from "@/components/Pager";
import { PersonLink } from "@/components/PersonLink";
import type { Comment, FeedItem, User } from "@/lib/api/types";
import { COMMENT_PAGE_SIZE, commentErrorMessage, useAddComment, useComments, useDeleteComment, useVoteComment } from "@/lib/hooks/useComments";
import { roleLabels } from "@/lib/hooks/useCurrentUser";
import { timeAgo } from "@/lib/timeAgo";

const action = "min-h-11 cursor-pointer rounded-lg px-2 font-medium hover:bg-panel";

function CommentForm({ user, submissionId, parent, onDone }: { user: User; submissionId: string; parent?: { id: string; name: string }; onDone: () => void }) {
  const add = useAddComment(user.id, submissionId);
  const [content, setContent] = useState("");

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim() || add.isPending) return;
    add.mutate({ content: content.trim(), parent_id: parent?.id ?? null }, { onSuccess: () => { setContent(""); onDone(); } });
  }

  return (
    <form onSubmit={send} className="space-y-3">
      <textarea aria-label={parent ? `Reply to ${parent.name}` : "Your comment"} placeholder={parent ? `Reply to ${parent.name}` : "Add a comment"} autoFocus={!!parent} value={content} onChange={(event) => setContent(event.target.value)} maxLength={2000} rows={parent ? 2 : 3} className="block w-full field" />
      <div className="flex flex-wrap gap-3">
        <Button variant={parent ? "secondary" : "primary"} type="submit" disabled={add.isPending || !content.trim()}>{add.isPending ? "Sending..." : parent ? "Send reply" : "Comment"}</Button>
        {parent && <Button onClick={onDone}>Cancel</Button>}
      </div>
      {add.isError && <Message tone="error" className="text-sm">{commentErrorMessage(add.error)}</Message>}
    </form>
  );
}

function Entry({ comment, clip, user, isReply = false }: { comment: Comment; clip: FeedItem; user: User; isReply?: boolean }) {
  const { author } = comment;
  const name = author.full_name ?? "Unnamed person";
  const [replying, setReplying] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const remove = useDeleteComment(user.id, clip.submission_id);
  const vote = useVoteComment(user.id, clip.submission_id);
  // Hidden for convenience only: the backend decides who may delete.
  const canDelete = author.id === user.id || clip.member_id === user.id || user.role === "ADMIN";
  const error = vote.error ?? remove.error;

  return (
    <li className="flex gap-3">
      <Avatar name={name} url={author.avatar_url} className={`${isReply ? "size-8 text-xs" : "size-11 text-sm"} bg-panel font-semibold`} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 wrap-break-word">
          {author.role === "MEMBER" || author.role === "COACH" ? <PersonLink id={author.id}>{name}</PersonLink> : <span className="font-semibold">{name}</span>}
          {author.role && author.role !== "MEMBER" && <span className="rounded-lg bg-selected px-2 py-0.5 text-sm font-semibold">{roleLabels[author.role]}</span>}
          <time dateTime={`${comment.created_at}Z`} className="text-sm text-muted">{timeAgo(comment.created_at)}</time>
        </p>
        <p className="mt-1 whitespace-pre-wrap wrap-break-word">{comment.content}</p>
        <div className="-ml-2 flex flex-wrap items-center gap-x-2 text-sm">
          <HelpfulButton count={comment.helpful_count} on={comment.is_helpful} of={`comment from ${name}`} disabled={vote.isPending} onChange={(on) => vote.mutate({ id: comment.id, on })} />
          {!isReply && <button type="button" aria-expanded={replying} onClick={() => setReplying(!replying)} className={action}>Reply<span className="sr-only"> to {name}</span></button>}
          {canDelete && !confirming && <button type="button" onClick={() => setConfirming(true)} className={action}>Delete<span className="sr-only"> comment from {name}</span></button>}
          {confirming && (
            <>
              <button type="button" autoFocus disabled={remove.isPending} onClick={() => remove.mutate(comment.id)} className={`${action} text-danger`}>{comment.replies.length ? "Yes, delete it and its replies" : "Yes, delete it"}</button>
              <button type="button" disabled={remove.isPending} onClick={() => setConfirming(false)} className={action}>Keep it</button>
            </>
          )}
        </div>
        {error && <Message tone="error" className="text-sm">{commentErrorMessage(error)}</Message>}
        {replying && <div className="mt-2"><CommentForm user={user} submissionId={clip.submission_id} parent={{ id: comment.id, name }} onDone={() => setReplying(false)} /></div>}
        {comment.replies.length > 0 && (
          <ul aria-label={`Replies to ${name}`} className="mt-4 space-y-4">
            {comment.replies.map((reply) => <Entry key={reply.id} comment={reply} clip={clip} user={user} isReply />)}
          </ul>
        )}
      </div>
    </li>
  );
}

export function Comments({ clip, user }: { clip: FeedItem; user: User }) {
  const [offset, setOffset] = useState(0);
  const query = useComments(user.id, clip.submission_id, offset);
  return (
    <section aria-labelledby="comments" className="space-y-6">
      <h2 id="comments">Comments{clip.comment_count > 0 && ` (${clip.comment_count})`}</h2>
      {/* The newest come first, so a new comment is on the first page. */}
      <CommentForm user={user} submissionId={clip.submission_id} onDone={() => setOffset(0)} />
      {query.isPending && <p role="status">Loading comments...</p>}
      {query.isError && <Message tone="error">{commentErrorMessage(query.error)}</Message>}
      {!query.isError && query.data?.length === 0 && <p className="text-muted">{offset > 0 ? "No more comments." : "No comments yet."}</p>}
      {!query.isError && !!query.data?.length && (
        <ul className="space-y-6">
          {query.data.map((comment) => <Entry key={comment.id} comment={comment} clip={clip} user={user} />)}
        </ul>
      )}
      <Pager label="Comment pages" offset={offset} pageSize={COMMENT_PAGE_SIZE} count={query.isError ? undefined : query.data?.length} busy={query.isFetching} onChange={setOffset} />
    </section>
  );
}
