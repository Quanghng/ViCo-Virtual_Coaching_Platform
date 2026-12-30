"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { Notification } from "@/lib/api/types";
import { stopPolling } from "@/lib/hooks/useSubmissions";

const POLL_MS = 60_000;

function notificationsQueryKey(userId: string) {
  return ["notifications", userId] as const;
}

export function useNotifications(userId: string) {
  return useQuery({
    queryKey: notificationsQueryKey(userId),
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Notification[]>("/api/v1/notifications", { signal });
      return data;
    },
    retry: false,
    refetchOnWindowFocus: "always",
    // The live stream is faster, but coach approval has no event and a stream can drop.
    refetchInterval: (query) => stopPolling(query.state.error) ? false : POLL_MS,
  });
}

export function useMarkNotificationsRead(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => { await apiClient.post("/api/v1/notifications/read", { ids }); },
    // No refetch: the submission page marks again on fresh data, which would loop.
    onSuccess: (_, ids) => {
      queryClient.setQueryData<Notification[]>(notificationsQueryKey(userId), (items) =>
        items?.map((item) => ids.includes(item.id) ? { ...item, is_read: true } : item));
    },
  });
}
