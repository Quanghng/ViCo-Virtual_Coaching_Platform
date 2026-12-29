import { CircleAlert, CircleCheck, CircleDashed, CirclePlay, LoaderCircle, type LucideIcon } from "lucide-react";

import type { SubmissionStatus } from "@/lib/api/types";
import { submissionStatusLabels } from "@/lib/hooks/useSubmissions";

const looks: Record<SubmissionStatus, [LucideIcon, string]> = {
  DRAFT: [CircleDashed, "text-muted"],
  PENDING: [CircleDashed, "text-muted"],
  UPLOADED: [LoaderCircle, "text-muted"],
  TRANSCODING: [LoaderCircle, "text-muted"],
  READY: [CirclePlay, "text-accent"],
  REVIEWED: [CircleCheck, "text-accent"],
  FAILED: [CircleAlert, "text-danger"],
};

export function StatusBadge({ status }: { status: SubmissionStatus }) {
  const [Icon, color] = looks[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
      <Icon size={18} aria-hidden="true" className={`shrink-0 ${color}`} />
      {submissionStatusLabels[status]}
    </span>
  );
}
