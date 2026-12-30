"use client";

import { Avatar } from "@/components/Avatar";
import { Button, buttonClass } from "@/components/Button";
import { Message } from "@/components/Message";
import type { User } from "@/lib/api/types";
import { avatarErrorMessage, useSetAvatar } from "@/lib/hooks/useAvatar";

export function AvatarForm({ user }: { user: User }) {
  const save = useSetAvatar();
  return (
    <section aria-labelledby="photo" className="space-y-3 card">
      <h2 id="photo">Photo</h2>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={user.full_name ?? user.email} url={user.avatar_url} className="size-18 bg-background text-2xl font-bold" />
        <label className={buttonClass("secondary", "relative has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:opacity-50")}>
          {save.isPending ? "Saving..." : user.avatar_url ? "Change photo" : "Add a photo"}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={save.isPending}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = ""; // So the same file can be chosen again after an error.
              if (file) save.mutate(file);
            }}
          />
        </label>
        {user.avatar_url && <Button disabled={save.isPending} onClick={() => save.mutate(null)}>Remove photo</Button>}
      </div>
      <p className="text-sm text-muted">Everyone signed in to ViCo can see it next to your name.</p>
      {save.isSuccess && <p role="status" className="text-sm">{save.variables ? "Photo saved." : "Photo removed."}</p>}
      {save.isError && <Message tone="error">{avatarErrorMessage(save.error)}</Message>}
    </section>
  );
}
