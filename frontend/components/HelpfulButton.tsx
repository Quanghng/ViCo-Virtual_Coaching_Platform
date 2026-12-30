import { ThumbsUp } from "lucide-react";

/** `of` says what is voted on, for screen readers. */
export function HelpfulButton({ count, on, of, disabled, onChange }: { count: number; on: boolean; of: string; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={() => onChange(!on)} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 font-medium hover:bg-panel aria-pressed:text-accent disabled:cursor-default">
      <ThumbsUp size={18} aria-hidden="true" fill={on ? "currentColor" : "none"} />
      Helpful{count > 0 && ` ${count}`}<span className="sr-only"> for {of}</span>
    </button>
  );
}
