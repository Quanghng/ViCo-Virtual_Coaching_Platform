"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { MessageRenderer } from "@/app/submissions/_components/MessageRenderer";
import { messageErrorMessage, useMessages, usePostMessage } from "@/lib/hooks/useMessages";

export function ChatPanel({ conversationId, userId }: { conversationId: string; userId: string }) {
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
    <section className="border-b py-6" aria-labelledby="chat">
      <h2 id="chat" className="text-lg font-medium">Chat</h2>
      {messages.isPending && <p role="status" className="mt-2">Loading messages...</p>}
      {messages.isError && <p role="alert" className="mt-2 text-red-600">{messageErrorMessage(messages.error)}</p>}
      {messages.data && (
        <ul ref={listRef} aria-live="polite" className="mt-4 flex max-h-96 flex-col gap-2 overflow-y-auto">
          {messages.data.map((message) => <MessageRenderer key={message.id} message={message} userId={userId} />)}
          {messages.data.length === 0 && <li className="text-sm text-gray-500">No messages yet.</li>}
        </ul>
      )}
      <form onSubmit={send} className="mt-4 flex gap-2">
        <input aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={4000} className="min-w-0 flex-1 rounded border p-2" />
        <button type="submit" disabled={post.isPending || !draft.trim()} className="rounded border px-3 disabled:opacity-50">Send</button>
      </form>
      {post.isError && <p role="alert" className="mt-2 text-red-600">{messageErrorMessage(post.error)}</p>}
    </section>
  );
}
