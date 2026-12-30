"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Notifications } from "@/components/Notifications";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";

const link = "inline-flex min-h-11 items-center font-medium underline-offset-8 hover:underline aria-[current=page]:underline aria-[current=page]:decoration-accent aria-[current=page]:decoration-3";

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
}

export function SiteNav() {
  const pathname = usePathname();
  const query = useCurrentUser();
  const user = query.isError ? undefined : query.data;
  const current = (href: string) => (pathname.startsWith(href) ? "page" : undefined);

  return (
    <nav aria-label="Main navigation" className="border-b">
      <div className="mx-auto flex min-h-16 w-full max-w-screen-2xl items-center gap-3 px-4 sm:gap-7 sm:px-8">
        <Link href={user ? "/submissions" : "/"} className="mr-auto inline-flex min-h-11 items-center text-xl font-extrabold font-stretch-expanded">ViCo</Link>
        {user && <Link href="/feed" aria-current={current("/feed")} className={link}>Feed</Link>}
        {user && <Link href="/submissions" aria-current={current("/submissions")} className={link}>Submissions</Link>}
        {/* Hidden for convenience only: the backend refuses non-admins. */}
        {user?.role === "ADMIN" && <Link href="/admin" aria-current={current("/admin")} className={link}>Users</Link>}
        {user && <Notifications key={user.id} userId={user.id} />}
        {user && (
          <Link href="/profile" aria-label="Account" title="Account" aria-current={current("/profile")} className="grid size-11 place-items-center rounded-full bg-panel text-sm font-semibold aria-[current=page]:bg-accent aria-[current=page]:text-on-accent">
            {initials(user.full_name ?? user.email)}
          </Link>
        )}
        {!user && !query.isPending && <Link href="/profile" aria-current={current("/profile")} className={link}>Sign in</Link>}
      </div>
    </nav>
  );
}
