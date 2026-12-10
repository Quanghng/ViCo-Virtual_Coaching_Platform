"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import type { Message } from "@/lib/api/types";

export function messagesQueryKey(userId: string | undefined, conversationId: string) {
  return ["messages", userId, conversationId] as const;
}

export function messageErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 404: return "Conversation not found or access unavailable.";
      case 422: return "Enter a message of up to 4000 characters.";
    }
  }
  return "Could not reach the service. Please try again.";
}

export function useMessages(userId: string | undefined, conversationId: string) {
  return useQuery({
    queryKey: messagesQueryKey(userId, conversationId),
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Message[]>(
        `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
        { signal },
      );
      return data;
    },
    enabled: !!userId && !!conversationId,
    retry: false,
  });
}

export function usePostMessage(userId: string | undefined, conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (content: string) => {
      const { data } = await apiClient.post<Message>(
        `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
        { content },
      );
      return data;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: messagesQueryKey(userId, conversationId) }),
  });
}
