import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";

/** An error (announced to screen readers) or an empty state. */
export function Message({ tone, className = "", children }: { tone: "error" | "empty"; className?: string; children: ReactNode }) {
  if (tone === "empty") return <p className={`card text-muted ${className}`}>{children}</p>;
  return (
    <p role="alert" className={`flex items-start gap-2 text-danger ${className}`}>
      <CircleAlert size={18} aria-hidden="true" className="mt-0.75 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
