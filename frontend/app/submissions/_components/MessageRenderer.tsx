import type { Message } from "@/lib/api/types";

/** Exhaustive on `type`: a new backend message type fails the type check here. */
export function MessageRenderer({ message, userId, coachName }: { message: Message; userId: string; coachName: string | null }) {
  const time = <time dateTime={message.created_at} className="mt-0.5 block text-xs text-muted">{new Date(message.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>;
  const event = "py-1 text-center text-sm text-muted";
  switch (message.type) {
    case "TEXT":
      return (
        <li className={`max-w-[85%] rounded-lg px-3 py-2 ${message.sender_id === userId ? "ml-auto bg-selected" : "mr-auto bg-panel"}`}>
          <p className="whitespace-pre-wrap wrap-break-word">{message.content}</p>{time}
        </li>
      );
    case "SYSTEM":
      return <li className={event}>{message.content ?? "System update"}{time}</li>;
    case "MEDIA_SUBMISSION":
      return <li className={event}>Video clip is ready for review.{time}</li>;
    case "REVIEW":
      return <li className={event}>Feedback from {coachName ?? "the coach"}.{time}</li>;
  }
}
