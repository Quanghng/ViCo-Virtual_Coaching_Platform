"use client";

import type { FormEvent } from "react";

import { Button } from "@/components/Button";
import { Message } from "@/components/Message";
import { trainerErrorMessage, useTrainerProfile, useUpdateTrainerProfile } from "@/lib/hooks/useTrainers";

const field = "w-full field";

export function TrainerProfileForm({ userId }: { userId: string }) {
  const profile = useTrainerProfile(userId);
  const update = useUpdateTrainerProfile(userId);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name)).trim();
    update.mutate({
      full_name: text("full_name"),
      specialization: text("specialization") || null,
      bio: text("bio") || null,
    });
  }

  if (profile.isPending) return <p role="status">Loading trainer profile...</p>;
  if (!profile.data) return <Message tone="error">{trainerErrorMessage(profile.error)}</Message>;

  return (
    <section aria-labelledby="trainer-profile" className="space-y-3 card">
      <h2 id="trainer-profile">Trainer profile</h2>
      <p className="text-sm text-muted">
        {profile.data.is_approved
          ? "You are approved. Clients see this profile when they choose a trainer."
          : "Waiting for approval. Clients can choose you once an administrator approves your account."}
      </p>
      <form onSubmit={handleSubmit} className="space-y-3">
        <label className="block space-y-1 text-sm">
          <span>Name</span>
          <input name="full_name" className={field} defaultValue={profile.data.full_name ?? ""} maxLength={255} required />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Specialization</span>
          <input name="specialization" className={field} defaultValue={profile.data.specialization ?? ""} maxLength={255} />
        </label>
        <label className="block space-y-1 text-sm">
          <span>Bio</span>
          <textarea name="bio" className={field} defaultValue={profile.data.bio ?? ""} maxLength={2000} rows={4} />
        </label>
        <Button variant="primary" type="submit" disabled={update.isPending}>
          {update.isPending ? "Saving..." : "Save profile"}
        </Button>
        {update.isSuccess && <p role="status" className="text-sm">Profile saved.</p>}
        {update.isError && <Message tone="error">{trainerErrorMessage(update.error)}</Message>}
      </form>
    </section>
  );
}
