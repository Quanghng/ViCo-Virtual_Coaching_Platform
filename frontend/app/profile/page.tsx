"use client";

import { useState, type FormEvent } from "react";

import { useQueryClient } from "@tanstack/react-query";

import {
  currentUserQueryKey,
  useCurrentUser,
} from "@/lib/hooks/useCurrentUser";
import { useLogin } from "@/lib/hooks/useLogin";

export default function ProfilePage() {
  const [email, setEmail] = useState("trainer1@test.com");
  const [password, setPassword] = useState("supersecret123");

  const login = useLogin();
  const queryClient = useQueryClient();
  const { data: user, isLoading, isError } = useCurrentUser();

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    await login.mutateAsync({ email, password });
    await queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
  }

  return (
    <main className="mx-auto max-w-md space-y-6 p-8">
      <h1 className="text-2xl font-semibold">Profile</h1>

      <form onSubmit={handleLogin} className="space-y-3">
        <input
          className="w-full rounded border p-2"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email"
          type="email"
        />
        <input
          className="w-full rounded border p-2"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          type="password"
        />
        <button
          type="submit"
          disabled={login.isPending}
          className="rounded bg-black px-4 py-2 text-white disabled:opacity-50"
        >
          {login.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>

      {login.isError && (
        <p className="text-red-600">Login failed. Check your credentials.</p>
      )}

      <section className="rounded border p-4">
        {isLoading && <p>Loading profile…</p>}
        {isError && !user && <p>Not authenticated yet.</p>}
        {user && (
          <div className="space-y-1">
            <p className="text-sm text-gray-600">{user.email}</p>
            <p className="text-lg">
              Role: <strong>{user.role}</strong>
            </p>
          </div>
        )}
      </section>
    </main>
  );
}
