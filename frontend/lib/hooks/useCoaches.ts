"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import type { Coach, CoachProfile, CoachProfileUpdate } from "@/lib/api/types";
import { currentUserQueryKey } from "@/lib/hooks/useCurrentUser";

const profileKey = (userId: string) => ["coaches", userId, "me"] as const;

export function coachErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403: return "You do not have permission to perform this action.";
      case 404: return "Coach not found.";
      case 409: return "Approve this coach before verifying them.";
      case 422: return "Enter a name, and shorten any field that is too long.";
    }
  }
  return "Could not reach the service. Please try again.";
}

/** Coaches a member can submit to. Pass undefined to skip the request. */
export function useCoaches(userId: string | undefined) {
  return useQuery({
    queryKey: ["coaches", userId, "list"] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Coach[]>("/api/v1/coaches", { signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
  });
}

export function useCoachProfile(userId: string) {
  return useQuery({
    queryKey: profileKey(userId),
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<CoachProfile>("/api/v1/coaches/me", { signal });
      return data;
    },
    retry: false,
  });
}

export function useUpdateCoachProfile(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CoachProfileUpdate) => {
      const { data } = await apiClient.put<CoachProfile>("/api/v1/coaches/me", input);
      return data;
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(profileKey(userId), profile);
      void queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
    },
  });
}

export function useApproveCoach(adminId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (coachId: string) => {
      await apiClient.post(`/api/v1/coaches/${encodeURIComponent(coachId)}/approve`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users", adminId, "list"] }),
  });
}

export function useVerifyCoach(adminId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ coachId, verified }: { coachId: string; verified: boolean }) => {
      const url = `/api/v1/coaches/${encodeURIComponent(coachId)}/verify`;
      await (verified ? apiClient.post(url) : apiClient.delete(url));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users", adminId, "list"] }),
  });
}
