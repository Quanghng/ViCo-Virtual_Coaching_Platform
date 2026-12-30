"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import axios, { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import { currentUserQueryKey } from "@/lib/hooks/useCurrentUser";

const SIZE = 512;

class UnreadablePhoto extends Error {}

export function avatarErrorMessage(error: unknown): string {
  if (error instanceof UnreadablePhoto) return "That file could not be read as a photo. Choose another one.";
  if (isAxiosError(error) && error.response?.status === 401) return "Your session has expired. Sign in again.";
  return rateLimitMessage(error) ?? "Could not save the photo. Please try again.";
}

/** The middle square as a small JPEG. Drawing it again also drops the photo's metadata, such as where it was taken. */
async function toAvatar(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new UnreadablePhoto(); });
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "white"; // JPEG has no transparency.
  context.fillRect(0, 0, SIZE, SIZE);
  context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  image.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new UnreadablePhoto();
  return blob;
}

/** Saves a new photo, or removes the current one with `null`. */
export function useSetAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File | null) => {
      if (!file) return void await apiClient.delete("/api/v1/users/me/avatar");
      const photo = await toAvatar(file);
      const { data } = await apiClient.post<{ avatar_id: string; upload_url: string; required_headers: Record<string, string> }>("/api/v1/users/me/avatar", { size_bytes: photo.size });
      // Bare axios, not apiClient: the bearer interceptor would break the S3 signature.
      await axios.put(data.upload_url, photo, { headers: data.required_headers });
      await apiClient.put("/api/v1/users/me/avatar", { avatar_id: data.avatar_id });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: currentUserQueryKey }),
  });
}
