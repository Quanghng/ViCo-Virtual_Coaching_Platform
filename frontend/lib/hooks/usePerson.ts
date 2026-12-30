import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { Person } from "@/lib/api/types";

export function personErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 404:
      case 422: return "This profile does not exist or is not available.";
    }
  }
  return rateLimitMessage(error) ?? "Could not reach the service. Please try again.";
}

export function usePerson(userId: string | undefined, personId: string) {
  return useQuery({
    queryKey: ["people", userId, personId] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Person>(`/api/v1/people/${encodeURIComponent(personId)}`, { signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
    refetchOnMount: "always",
  });
}

export function useFollow(userId: string, personId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (on: boolean) => { await apiClient[on ? "put" : "delete"](`/api/v1/people/${encodeURIComponent(personId)}/follow`); },
    onSuccess: (_, on) => {
      queryClient.setQueryData<Person>(["people", userId, personId], (person) => person && { ...person, is_following: on });
    },
  });
}
