import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { Thanks } from "@/lib/api/types";

export const THANKS_PAGE_SIZE = 20;
export const THANKS_MAX_LENGTH = 280;

export function thanksErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403: return "You can thank a coach once they have given you feedback.";
      case 404: return "This thank-you or profile is no longer available.";
      case 422: return `Write a thank-you of up to ${THANKS_MAX_LENGTH} characters.`;
    }
  }
  return rateLimitMessage(error) ?? "Could not reach the service. Please try again.";
}

const urlOf = (coachId: string) => `/api/v1/people/${encodeURIComponent(coachId)}/thanks`;

export function useThanks(userId: string, coachId: string, offset: number) {
  return useQuery({
    queryKey: ["thanks", userId, coachId, offset] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Thanks[]>(urlOf(coachId), { params: { limit: THANKS_PAGE_SIZE, offset }, signal });
      return data;
    },
    retry: false,
    refetchOnMount: "always",
  });
}

export function useThank(userId: string, coachId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (content: string) => { await apiClient.put(urlOf(coachId), { content }); },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["thanks", userId, coachId] }),
  });
}

export function useDeleteThanks(userId: string, coachId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (authorId: string) => { await apiClient.delete(`${urlOf(coachId)}/${encodeURIComponent(authorId)}`); },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["thanks", userId, coachId] }),
  });
}
