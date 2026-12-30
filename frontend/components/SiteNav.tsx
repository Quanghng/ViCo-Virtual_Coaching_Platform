"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Avatar } from "@/components/Avatar";
import { Notifications } from "@/components/Notifications";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";

const link = "inline-flex min-h-11 items-center font-medium underline-offset-8 hover:underline aria-[current=page]:underline aria-[current=page]:decoration-accent aria-[current=page]:decoration-3";

export function SiteNav() {
  const pathname = usePathname();
  const query = useCurrentUser();
  const user = query.isError ? undefined : query.data;
  // Administrators have no public profile.
  const own = user && user.role !== "ADMIN" ? `/people/${user.id}` : "/profile";
  const current = (href: string) => (pathname.startsWith(href) ? "page" : undefined);

  return (
    <nav aria-label="Main navigation" className="border-b">
      <div className="mx-auto flex min-h-16 w-full max-w-screen-2xl items-center gap-2 px-4 sm:gap-7 sm:px-8">
        <Link href={user ? "/submissions" : "/"} className="mr-auto inline-flex min-h-11 items-center text-xl font-extrabold font-stretch-expanded">ViCo</Link>
        {user && <Link href="/feed" aria-current={current("/feed")} className={link}>Feed</Link>}
        {user && <Link href="/submissions" aria-current={current("/submissions")} className={link}>Submissions</Link>}
        {/* Hidden for convenience only: the backend refuses non-admins. */}
        {user?.role === "ADMIN" && <Link href="/admin" aria-current={current("/admin")} className={link}>Users</Link>}
        {user && <Notifications key={user.id} userId={user.id} />}
        {user && (
          <Link href={own} aria-label={own === "/profile" ? "Account" : "Your profile"} title={own === "/profile" ? "Account" : "Your profile"} aria-current={current(own) ?? current("/profile")} className="shrink-0 rounded-full aria-[current=page]:ring-3 aria-[current=page]:ring-accent">
            <Avatar name={user.full_name ?? user.email} url={user.avatar_url} />
          </Link>
        )}
        {!user && !query.isPending && <Link href="/profile" aria-current={current("/profile")} className={link}>Sign in</Link>}
      </div>
    </nav>
  );
}
