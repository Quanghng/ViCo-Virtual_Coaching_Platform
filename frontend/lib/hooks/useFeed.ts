"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import type { FeedItem, Submission } from "@/lib/api/types";
import { submissionDetailOptions, submissionErrorMessage } from "@/lib/hooks/useSubmissions";

export const FEED_PAGE_SIZE = 20;

export function claimErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403: return "An administrator must approve your coach profile before you can pick clips.";
      case 404: return "This clip is no longer in the feed. Another coach may have picked it.";
    }
  }
  return "Could not reach the service. Please try again.";
}

export function useFeed(userId: string | undefined, waiting: boolean, offset: number) {
  return useQuery({
    queryKey: ["feed", userId, waiting, offset] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<FeedItem[]>("/api/v1/feed", { params: { waiting, limit: FEED_PAGE_SIZE, offset }, signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
    refetchOnMount: "always",
  });
}

export function useClaimClip(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (submissionId: string) => {
      const { data } = await apiClient.post<Submission>(`/api/v1/feed/${encodeURIComponent(submissionId)}/claim`);
      return data;
    },
    onSuccess: (submission) => {
      queryClient.setQueryData(submissionDetailOptions(userId, submission.id).queryKey, submission);
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId] });
    },
    // Also after an error: the clip may be gone.
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ["feed", userId] }); },
  });
}

export function releaseErrorMessage(error: unknown): string {
  return isAxiosError(error) && error.response?.status === 404 ? "This clip can no longer be given back." : submissionErrorMessage(error);
}

export function useReleaseClip(userId: string | undefined, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => { await apiClient.delete(`/api/v1/feed/${encodeURIComponent(submissionId)}/claim`); },
    onSuccess: () => {
      // Not the detail: the coach just lost access to it and is leaving the page.
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId, "list"] });
      void queryClient.invalidateQueries({ queryKey: ["feed", userId] });
    },
  });
}

export function useSetClipPublic(userId: string | undefined, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (isPublic: boolean) => {
      const { data } = await apiClient.patch<Submission>(`/api/v1/submissions/${encodeURIComponent(submissionId)}`, { is_public: isPublic });
      return data;
    },
    onSuccess: (submission) => {
      queryClient.setQueryData(submissionDetailOptions(userId, submissionId).queryKey, submission);
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId, "list"] });
      void queryClient.invalidateQueries({ queryKey: ["feed", userId] });
    },
  });
}
