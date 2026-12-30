"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { MessageCircle, X } from "lucide-react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { MessageRenderer } from "@/app/submissions/_components/MessageRenderer";
import { messageErrorMessage, useMessages, usePostMessage } from "@/lib/hooks/useMessages";

/** A round button in the corner that opens the chat in a window over the page. */
export function ChatPanel({ conversationId, userId, coachName }: { conversationId: string; userId: string; coachName: string | null }) {
  const messages = useMessages(userId, conversationId);
  const post = usePostMessage(userId, conversationId);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const lastMessageId = messages.data?.at(-1)?.id;

  // Being on the page marks the notification as read, so the button has to say that there is something new.
  const newestId = messages.data?.findLast((message) => message.type === "TEXT" && message.sender_id !== userId)?.id;
  const seenKey = `chat_seen:${userId}:${conversationId}`;
  const unread = !open && !!newestId && localStorage.getItem(seenKey) !== newestId;

  useEffect(() => {
    if (open && newestId) localStorage.setItem(seenKey, newestId);
  }, [open, newestId, seenKey]);

  // Scrolls the list only, not the page. Keyed on the id, so a refetch without a new message leaves it alone. A closed window cannot scroll, so also on opening.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [lastMessageId, open]);

  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    post.mutate(content, { onSuccess: () => setDraft("") });
  }

  return (
    <div
      onKeyDown={(event) => { if (event.key === "Escape" && open) close(); }}
      className="fixed right-4 bottom-4 z-40"
    >
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-controls="chat-window"
        aria-label={unread ? "Chat, new messages" : "Chat"}
        title={open ? "Close chat" : "Open chat"}
        onClick={() => setOpen(!open)}
        className="flex size-14 cursor-pointer items-center justify-center rounded-full border border-control bg-panel transition-colors hover:bg-selected aria-expanded:bg-selected"
      >
        <span className="relative">
          <MessageCircle size={22} aria-hidden="true" />
          {unread && <span aria-hidden="true" className="absolute -top-1 -right-1 size-3 rounded-full border-2 border-panel bg-accent" />}
        </span>
      </button>
      <p role="status" className="sr-only">{unread && "New messages in the chat"}</p>
      <section id="chat-window" aria-labelledby="chat" hidden={!open} className="fixed inset-x-4 bottom-22 flex h-[60dvh] flex-col rounded-xl border border-control bg-background p-4 md:left-auto md:w-96">
        <div className="flex items-center justify-between gap-3">
          <h2 id="chat">Chat</h2>
          <Button variant="icon" aria-label="Close chat" title="Close chat" onClick={close}><X size={18} aria-hidden="true" /></Button>
        </div>
        {messages.isPending && <p role="status" className="mt-2">Loading messages...</p>}
        {messages.isError && (
          <div className="mt-3 space-y-3">
            <Message tone="error" className="text-sm">{messageErrorMessage(messages.error)}</Message>
            <Button disabled={messages.isFetching} onClick={() => void messages.refetch()}>Try again</Button>
          </div>
        )}
        {messages.data && (
          <ul ref={listRef} aria-live="polite" className="mt-4 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
            {messages.data.map((message) => <MessageRenderer key={message.id} message={message} userId={userId} coachName={coachName} />)}
            {messages.data.length === 0 && <li className="text-sm text-muted">No messages yet. Ask a question or say hello.</li>}
          </ul>
        )}
        <form onSubmit={send} className="mt-auto flex gap-2 pt-4">
          <input aria-label="Message" placeholder="Write a message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} className="min-w-0 flex-1 field" />
          <Button variant="primary" type="submit" disabled={post.isPending || !draft.trim()}>Send</Button>
        </form>
        {post.isError && <Message tone="error" className="mt-2">{messageErrorMessage(post.error)}</Message>}
      </section>
    </div>
  );
}
