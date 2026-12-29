"use client";

import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";

import { useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import type { UserRole } from "@/lib/api/types";
import { authErrorMessage, useRegister } from "@/lib/hooks/useAuth";
import { currentUserQueryKey } from "@/lib/hooks/useCurrentUser";
import { useLogin } from "@/lib/hooks/useLogin";

const field = "w-full field";
const label = "mb-1 block text-sm font-medium";

/** Sign-in and sign-up. `signup` is "member" or "coach" to open on sign-up with that role chosen. */
export function AuthForm({ signup, checking }: { signup: string | null; checking: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<Exclude<UserRole, "ADMIN">>(signup === "coach" ? "COACH" : "MEMBER");
  const [mode, setMode] = useState<"signin" | "signup">(signup ? "signup" : "signin");

  const login = useLogin();
  const register = useRegister();
  const queryClient = useQueryClient();
  const router = useRouter();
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
      await queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
      router.replace("/submissions");
    } catch {
      // Surfaced through the mutation error below.
    }
  }

  function handleTabKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const next = mode === "signin" ? "signup" : "signin";
    setMode(next);
    document.getElementById(`${next}-tab`)?.focus();
  }

  return (
    <main className="grid flex-1 content-start lg:grid-cols-2 lg:content-stretch">
      <div className="cobalt flex flex-col justify-between gap-8 px-4 pt-8 sm:px-8 lg:pt-24">
        <div className="mx-auto w-full max-w-md lg:mx-0 lg:max-w-xl">
          <h1 className="lg:text-6xl">{mode === "signin" ? "Welcome back" : "Create your account"}</h1>
          <p className="mt-3 text-lg">
            {mode === "signin"
              ? "Your clips, notes and conversations are where you left them."
              : role === "COACH"
                ? "Watch clips at your own pace and pin your notes to the moment they are about."
                : "Send a short clip to a coach you choose and get notes on the exact moment."}
          </p>
        </div>
        <div aria-hidden="true" className="ruler" />
      </div>

      <div className="mx-auto w-full max-w-md space-y-6 px-4 py-8 lg:py-24">
        {checking && <p role="status" className="sr-only">Checking session...</p>}
        <div className="flex gap-1 rounded-xl bg-panel p-1" role="tablist" aria-label="Sign in or sign up" onKeyDown={handleTabKey}>
          {(["signin", "signup"] as const).map((m) => (
            <button key={m} id={`${m}-tab`} type="button" role="tab" aria-selected={mode === m} aria-controls="auth-panel" tabIndex={mode === m ? 0 : -1} onClick={() => setMode(m)} className={`min-h-11 flex-1 cursor-pointer rounded-lg font-semibold ${mode === m ? "bg-background" : "text-muted hover:text-foreground"}`}>
              {m === "signin" ? "Sign in" : "Sign up"}
            </button>
          ))}
        </div>
        <div id="auth-panel" role="tabpanel" aria-labelledby={`${mode}-tab`}>
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <>
                <div>
                  <label htmlFor="role" className={label}>Role</label>
                  <select id="role" aria-describedby="role-hint" className={field} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                    <option value="MEMBER">I want feedback</option>
                    <option value="COACH">I give feedback</option>
                  </select>
                  <p id="role-hint" className="mt-1 text-sm text-muted">
                    {role === "COACH"
                      ? "An administrator approves each coach before members can choose them."
                      : "You choose a coach for each clip."}
                  </p>
                </div>
                <div>
                  <label htmlFor="full-name" className={label}>Full name</label>
                  <input id="full-name" className={field} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" maxLength={255} required />
                </div>
              </>
            )}
            <div>
              <label htmlFor="email" className={label}>Email</label>
              <input id="email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" required />
            </div>
            <div>
              <label htmlFor="password" className={label}>Password</label>
              <input id="password" aria-describedby={mode === "signup" ? "password-hint" : undefined} className={field} value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} maxLength={72} required />
              {mode === "signup" && <p id="password-hint" className="mt-1 text-sm text-muted">8 to 72 characters.</p>}
            </div>
            {error && <Message tone="error">{authErrorMessage(error)}</Message>}
            <Button variant="primary" type="submit" className="w-full" disabled={pending}>
              {pending ? "Working..." : mode === "signup" ? "Create account" : "Sign in"}
            </Button>
          </form>
        </div>
      </div>
    </main>
  );
}
