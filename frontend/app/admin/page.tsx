"use client";

import { useState } from "react";
import { isAxiosError } from "axios";

import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { USER_PAGE_SIZE, useUsers } from "@/lib/hooks/useUsers";

export default function AdminPage() {
  const me = useCurrentUser();
  const [offset, setOffset] = useState(0);
  const isAdmin = me.data?.role === "ADMIN";
  const users = useUsers(isAdmin ? me.data?.id : undefined, offset);

  if (me.isPending) return <main className="p-8"><p role="status">Loading account...</p></main>;
  if (me.isError || !me.data) return <main className="p-8"><p role="alert">Sign in on the Account page first.</p></main>;
  // The backend enforces this; the check only avoids a pointless request.
  if (!isAdmin) return <main className="p-8"><p role="alert">Admins only.</p></main>;

  return (
    <main className="mx-auto max-w-5xl p-8">
      <h1 className="mb-4 text-2xl font-semibold">All users</h1>
      {users.isPending && <p role="status">Loading users...</p>}
      {users.isError && <p role="alert" className="text-red-600">{isAxiosError(users.error) && users.error.response?.status === 403 ? "Admins only." : "Could not load users."}</p>}
      {users.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b"><th className="p-2">ID</th><th className="p-2">Email</th><th className="p-2">Name</th><th className="p-2">Role</th><th className="p-2">Active</th></tr></thead>
            <tbody>
              {users.data.map((u) => (
                <tr key={u.id} className="border-b">
                  <td className="p-2"><code className="break-all">{u.id}</code></td>
                  <td className="p-2">{u.email}</td>
                  <td className="p-2">{u.full_name ?? "-"}</td>
                  <td className="p-2">{u.role}</td>
                  <td className="p-2">{u.is_active ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex gap-2">
            <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - USER_PAGE_SIZE))} className="rounded border px-3 py-1 disabled:opacity-50">Previous</button>
            <button type="button" disabled={users.data.length < USER_PAGE_SIZE} onClick={() => setOffset(offset + USER_PAGE_SIZE)} className="rounded border px-3 py-1 disabled:opacity-50">Next</button>
          </div>
        </div>
      )}
    </main>
  );
}
