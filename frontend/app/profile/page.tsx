"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { AuthForm } from "@/app/profile/_components/AuthForm";
import { AvatarForm } from "@/app/profile/_components/AvatarForm";
import { CoachProfileForm } from "@/app/profile/_components/CoachProfileForm";
import { Button } from "@/components/Button";
import { useLogout } from "@/lib/hooks/useAuth";
import { roleLabels, useCurrentUser } from "@/lib/hooks/useCurrentUser";

function Profile() {
  // "member" or "coach" when a sign-up link on the landing page was used.
  const signup = useSearchParams()?.get("signup") ?? null;
  const logout = useLogout();
  const { data: user, isLoading } = useCurrentUser();

  if (!user) return <AuthForm key={signup} signup={signup} checking={isLoading} />;

  return (
    <main className="mx-auto w-full max-w-md space-y-6 px-4 py-8">
      <h1>Account</h1>
      <section aria-label="Current user" className="space-y-2 card">
        <p>{user.full_name ?? user.email}</p>
        <p className="text-sm text-muted">{user.email}</p>
        <p>Role: <strong>{roleLabels[user.role]}</strong></p>
        <Button onClick={logout}>Sign out</Button>
      </section>
      <AvatarForm user={user} />
      {user.role === "COACH" && <CoachProfileForm key={user.id} userId={user.id} />}
    </main>
  );
}

export default function ProfilePage() {
  return <Suspense><Profile /></Suspense>;
}
