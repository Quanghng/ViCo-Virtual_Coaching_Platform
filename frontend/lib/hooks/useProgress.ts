import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { FeedItem } from "@/lib/api/types";

export function progressErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 404: return "One of these clips is no longer public. Choose another one.";
    }
  }
  return rateLimitMessage(error) ?? "Could not reach the service. Please try again.";
}

/** The member's pinned clips, before and after, or an empty list. */
export function useProgress(userId: string, personId: string) {
  return useQuery({
    // Under "feed", so making a clip private or public also reloads the pair.
    queryKey: ["feed", userId, "progress", personId] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<FeedItem[]>(`/api/v1/people/${encodeURIComponent(personId)}/progress`, { signal });
      return data;
    },
    retry: false,
    refetchOnMount: "always",
  });
}

/** Pins two of the user's own clips, or with null removes the pair. */
export function usePinProgress(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (pair: { before_id: string; after_id: string } | null) => {
      if (pair) await apiClient.put("/api/v1/users/me/progress", pair);
      else await apiClient.delete("/api/v1/users/me/progress");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["feed", userId, "progress", userId] }),
  });
}
