import type { Message } from "@/lib/api/types";

/** Exhaustive on `type`: a new backend message type fails the type check here. */
export function MessageRenderer({ message, userId, coachName }: { message: Message; userId: string; coachName: string | null }) {
  const time = <time dateTime={message.created_at} className="ml-2 text-xs text-muted">{new Date(message.created_at).toLocaleString()}</time>;
  switch (message.type) {
    case "TEXT":
      return (
        <li className={`max-w-[85%] rounded-lg px-3 py-2 ${message.sender_id === userId ? "ml-auto bg-selected" : "bg-panel"}`}>
          <p className="whitespace-pre-wrap wrap-break-word">{message.content}</p>{time}
        </li>
      );
    case "SYSTEM":
      return <li className="text-center text-sm text-muted">{message.content ?? "System update"}{time}</li>;
    case "MEDIA_SUBMISSION":
      return <li className="text-center text-sm text-muted">Video clip is ready for review.{time}</li>;
    case "REVIEW":
      return <li className="text-center text-sm text-muted">Feedback from {coachName ?? "the coach"}.{time}</li>;
  }
}
