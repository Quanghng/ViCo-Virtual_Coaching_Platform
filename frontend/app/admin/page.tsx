"use client";

import { useState } from "react";
import { isAxiosError } from "axios";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { trainerErrorMessage, useApproveTrainer } from "@/lib/hooks/useTrainers";
import { USER_PAGE_SIZE, useUsers } from "@/lib/hooks/useUsers";

export default function AdminPage() {
  const me = useCurrentUser();
  const [offset, setOffset] = useState(0);
  const isAdmin = me.data?.role === "ADMIN";
  const users = useUsers(isAdmin ? me.data?.id : undefined, offset);
  const approve = useApproveTrainer(me.data?.id);

  if (me.isPending) return <main className="p-8"><p role="status">Loading account...</p></main>;
  if (me.isError || !me.data) return <main className="p-8"><p role="alert">Sign in on the Account page first.</p></main>;
  // The backend enforces this; the check only avoids a pointless request.
  if (!isAdmin) return <main className="p-8"><p role="alert">Admins only.</p></main>;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8">
      <h1 className="mb-4">All users</h1>
      {users.isPending && <p role="status">Loading users...</p>}
      {users.isError && <Message tone="error">{isAxiosError(users.error) && users.error.response?.status === 403 ? "Admins only." : "Could not load users."}</Message>}
      {approve.isError && <Message tone="error">{trainerErrorMessage(approve.error)}</Message>}
      {users.data && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b"><th className="p-2">ID</th><th className="p-2">Email</th><th className="p-2">Name</th><th className="p-2">Role</th><th className="p-2">Active</th><th className="p-2">Approved trainer</th></tr></thead>
            <tbody>
              {users.data.map((u) => (
                <tr key={u.id} className="border-b">
                  <td className="p-2"><code className="whitespace-nowrap">{u.id}</code></td>
                  <td className="p-2">{u.email}</td>
                  <td className="p-2">{u.full_name ?? "-"}</td>
                  <td className="p-2">{u.role}</td>
                  <td className="p-2">{u.is_active ? "Yes" : "No"}</td>
                  <td className="p-2">
                    {u.role !== "TRAINER" ? "-" : u.is_approved_trainer ? "Yes" : (
                      <Button aria-label={`Approve ${u.email}`} disabled={approve.isPending} onClick={() => approve.mutate(u.id)}>Approve</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex gap-2">
            <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - USER_PAGE_SIZE))}>Previous</Button>
            <Button disabled={users.data.length < USER_PAGE_SIZE} onClick={() => setOffset(offset + USER_PAGE_SIZE)}>Next</Button>
          </div>
        </div>
      )}
    </main>
  );
}
