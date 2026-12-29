"use client";

import { useState, type FormEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { CoachProfileForm } from "@/app/profile/_components/CoachProfileForm";
import type { UserRole } from "@/lib/api/types";
import { authErrorMessage, useLogout, useRegister } from "@/lib/hooks/useAuth";
import { currentUserQueryKey, roleLabels, useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useLogin } from "@/lib/hooks/useLogin";

const field = "w-full field";

export default function ProfilePage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<Exclude<UserRole, "ADMIN">>("MEMBER");
  const [mode, setMode] = useState<"signin" | "signup">("signin");

  const login = useLogin();
  const register = useRegister();
  const logout = useLogout();
  const queryClient = useQueryClient();
  const { data: user, isLoading } = useCurrentUser();
  const pending = login.isPending || register.isPending;
  // Signing up also signs in, so that second step can fail on its own.
  const error = mode === "signup" ? register.error ?? (register.isSuccess ? login.error : null) : login.error;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      if (mode === "signup") {
        await register.mutateAsync({ email, password, full_name: fullName.trim(), role });
      }
      await login.mutateAsync({ email, password });
      // The page stays mounted, so sign-out would show these to the next person.
      setEmail("");
      setPassword("");
      await queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
    } catch {
      // Surfaced through the mutation error below.
    }
  }

  return (
    <main className="mx-auto w-full max-w-md space-y-6 px-4 py-8">
      <h1>Account</h1>

      {user ? (
        <>
          <section aria-label="Current user" className="space-y-2 card">
            <p>{user.full_name ?? user.email}</p>
            <p className="text-sm text-muted">{user.email}</p>
            <p>Role: <strong>{roleLabels[user.role]}</strong></p>
            <Button onClick={logout}>Sign out</Button>
          </section>
          {user.role === "COACH" && <CoachProfileForm key={user.id} userId={user.id} />}
        </>
      ) : (
        <>
          {isLoading && <p role="status">Checking session...</p>}
          <div className="flex gap-1 rounded-xl bg-panel p-1" role="tablist">
            {(["signin", "signup"] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`min-h-11 flex-1 cursor-pointer rounded-lg font-semibold ${mode === m ? "bg-background" : "text-muted hover:text-foreground"}`}>
                {m === "signin" ? "Sign in" : "Sign up"}
              </button>
            ))}
          </div>
          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === "signup" && (
              <>
                <input aria-label="Full name" className={field} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full name" maxLength={255} required />
                <select aria-label="Role" className={field} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                  <option value="MEMBER">I want feedback</option>
                  <option value="COACH">I give feedback</option>
                </select>
              </>
            )}
            <input aria-label="Email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" type="email" required />
            <input aria-label="Password" className={field} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (8-72 characters)" type="password" minLength={8} maxLength={72} required />
            <Button variant="primary" type="submit" disabled={pending}>
              {pending ? "Working..." : mode === "signup" ? "Create account" : "Sign in"}
            </Button>
          </form>
          {error && <Message tone="error">{authErrorMessage(error)}</Message>}
        </>
      )}
    </main>
  );
}
