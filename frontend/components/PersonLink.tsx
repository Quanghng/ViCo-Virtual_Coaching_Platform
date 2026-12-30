import Link from "next/link";
import type { ReactNode } from "react";

/** A person's name, leading to their profile. */
export function PersonLink({ id, children }: { id: string; children: ReactNode }) {
  return <Link href={`/people/${id}`} className="font-semibold text-foreground underline underline-offset-4 hover:text-accent">{children}</Link>;
}
