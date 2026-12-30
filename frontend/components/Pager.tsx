import { ArrowLeft, ArrowRight } from "lucide-react";

import { Button } from "@/components/Button";

/** Previous and next page of an offset list. Hidden while everything fits on one page. */
export function Pager({ label, offset, pageSize, count, busy, onChange }: { label: string; offset: number; pageSize: number; count: number | undefined; busy: boolean; onChange: (offset: number) => void }) {
  if (offset === 0 && count !== pageSize) return null;
  return (
    <nav aria-label={label} className="mt-4 flex items-center justify-end gap-3">
      <Button variant="icon" aria-label="Previous page" title="Previous page" disabled={offset === 0 || busy} onClick={() => onChange(Math.max(0, offset - pageSize))}><ArrowLeft size={18} aria-hidden="true" /></Button>
      <span className="text-sm">Page {offset / pageSize + 1}</span>
      <Button variant="icon" aria-label="Next page" title="Next page" disabled={busy || count !== pageSize} onClick={() => onChange(offset + pageSize)}><ArrowRight size={18} aria-hidden="true" /></Button>
    </nav>
  );
}
