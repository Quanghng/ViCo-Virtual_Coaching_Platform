"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { MessageRenderer } from "@/app/submissions/_components/MessageRenderer";
import { messageErrorMessage, useMessages, usePostMessage } from "@/lib/hooks/useMessages";

export function ChatPanel({ conversationId, userId, coachName }: { conversationId: string; userId: string; coachName: string | null }) {
  const messages = useMessages(userId, conversationId);
  const post = usePostMessage(userId, conversationId);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLUListElement>(null);
  const lastMessageId = messages.data?.at(-1)?.id;

  // Scrolls the list only, not the page. Keyed on the id, so a refetch without a new message leaves it alone.
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [lastMessageId]);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = draft.trim();
    if (!content) return;
    post.mutate(content, { onSuccess: () => setDraft("") });
  }

  return (
    <section aria-labelledby="chat">
      <h2 id="chat">Chat</h2>
      {messages.isPending && <p role="status" className="mt-2">Loading messages...</p>}
      {messages.isError && (
        <div className="mt-3 space-y-3">
          <Message tone="error" className="text-sm">{messageErrorMessage(messages.error)}</Message>
          <Button disabled={messages.isFetching} onClick={() => void messages.refetch()}>Try again</Button>
        </div>
      )}
      {messages.data && (
        <ul ref={listRef} aria-live="polite" className="mt-4 flex max-h-96 flex-col gap-2 overflow-y-auto">
          {messages.data.map((message) => <MessageRenderer key={message.id} message={message} userId={userId} coachName={coachName} />)}
          {messages.data.length === 0 && <li className="text-sm text-muted">No messages yet. Ask a question or say hello.</li>}
        </ul>
      )}
      <form onSubmit={send} className="mt-4 flex gap-2">
        <input aria-label="Message" placeholder="Write a message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} className="min-w-0 flex-1 field" />
        <Button variant="primary" type="submit" disabled={post.isPending || !draft.trim()}>Send</Button>
      </form>
      {post.isError && <Message tone="error" className="mt-2">{messageErrorMessage(post.error)}</Message>}
    </section>
  );
}
