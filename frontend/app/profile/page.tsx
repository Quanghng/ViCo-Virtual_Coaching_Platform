"use client";

import { useState, type FormEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";

import type { UserRole } from "@/lib/api/types";
import { authErrorMessage, useLogout, useRegister } from "@/lib/hooks/useAuth";
import { currentUserQueryKey, useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useLogin } from "@/lib/hooks/useLogin";

const field = "w-full rounded border p-2";

export default function ProfilePage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<Exclude<UserRole, "ADMIN">>("CLIENT");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [copied, setCopied] = useState(false);

  const login = useLogin();
  const register = useRegister();
  const logout = useLogout();
  const queryClient = useQueryClient();
  const { data: user, isLoading } = useCurrentUser();
  const pending = login.isPending || register.isPending;
  const error = mode === "signup" ? register.error : login.error;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      if (mode === "signup") {
        await register.mutateAsync({ email, password, full_name: fullName.trim() || undefined, role });
      }
      await login.mutateAsync({ email, password });
      await queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
    } catch {
      // Surfaced through the mutation error below.
    }
  }

  async function copyId() {
    if (!user) return;
    await navigator.clipboard.writeText(user.id);
    setCopied(true);
  }

  return (
    <main className="mx-auto max-w-md space-y-6 p-8">
      <h1 className="text-2xl font-semibold">Account</h1>

      {user ? (
        <section aria-label="Current user" className="space-y-2 rounded border p-4">
          <p>{user.full_name ?? user.email}</p>
          <p className="text-sm text-gray-600">{user.email}</p>
          <p>Role: <strong>{user.role}</strong></p>
          <p className="text-sm">User ID (give this to a client to pick you as trainer):</p>
          <p className="flex items-center gap-2">
            <code className="break-all text-sm">{user.id}</code>
            <button type="button" onClick={() => void copyId()} className="rounded border px-2 py-1 text-sm">{copied ? "Copied" : "Copy"}</button>
          </p>
          <button type="button" onClick={logout} className="rounded border px-3 py-1">Sign out</button>
        </section>
      ) : (
        <>
          {isLoading && <p role="status">Checking session...</p>}
          <div className="flex gap-2" role="tablist">
            {(["signin", "signup"] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`rounded border px-3 py-1 ${mode === m ? "font-semibold underline" : ""}`}>
                {m === "signin" ? "Sign in" : "Sign up"}
              </button>
            ))}
          </div>
          <form onSubmit={handleSubmit} className="space-y-3">
            {mode === "signup" && (
              <>
                <input aria-label="Full name" className={field} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full name (optional)" />
                <select aria-label="Role" className={field} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                  <option value="CLIENT">Client</option>
                  <option value="TRAINER">Trainer</option>
                </select>
              </>
            )}
            <input aria-label="Email" className={field} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" type="email" required />
            <input aria-label="Password" className={field} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (8-72 characters)" type="password" minLength={8} maxLength={72} required />
            <button type="submit" disabled={pending} className="rounded bg-black px-4 py-2 text-white disabled:opacity-50">
              {pending ? "Working..." : mode === "signup" ? "Create account" : "Sign in"}
            </button>
          </form>
          {error && <p role="alert" className="text-red-600">{authErrorMessage(error)}</p>}
        </>
      )}
    </main>
  );
}
