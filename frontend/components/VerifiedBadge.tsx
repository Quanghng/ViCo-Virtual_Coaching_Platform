import { BadgeCheck } from "lucide-react";

export function VerifiedBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
      <BadgeCheck size={18} aria-hidden="true" className="shrink-0 text-accent" />
      Verified
    </span>
  );
}
