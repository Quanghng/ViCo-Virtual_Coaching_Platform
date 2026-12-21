"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import type { Trainer, TrainerProfile, TrainerProfileUpdate } from "@/lib/api/types";
import { currentUserQueryKey } from "@/lib/hooks/useCurrentUser";

const profileKey = (userId: string) => ["trainers", userId, "me"] as const;

export function trainerErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403: return "You do not have permission to perform this action.";
      case 404: return "Trainer not found.";
      case 422: return "Enter a name, and shorten any field that is too long.";
    }
  }
  return "Could not reach the service. Please try again.";
}

/** Trainers a client can submit to. Pass undefined to skip the request. */
export function useTrainers(userId: string | undefined) {
  return useQuery({
    queryKey: ["trainers", userId, "list"] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Trainer[]>("/api/v1/trainers", { signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
  });
}

export function useTrainerProfile(userId: string) {
  return useQuery({
    queryKey: profileKey(userId),
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<TrainerProfile>("/api/v1/trainers/me", { signal });
      return data;
    },
    retry: false,
  });
}

export function useUpdateTrainerProfile(userId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TrainerProfileUpdate) => {
      const { data } = await apiClient.put<TrainerProfile>("/api/v1/trainers/me", input);
      return data;
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(profileKey(userId), profile);
      void queryClient.invalidateQueries({ queryKey: currentUserQueryKey });
    },
  });
}

export function useApproveTrainer(adminId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (trainerId: string) => {
      await apiClient.post(`/api/v1/trainers/${encodeURIComponent(trainerId)}/approve`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users", adminId, "list"] }),
  });
}
