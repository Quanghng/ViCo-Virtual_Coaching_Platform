"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import type { FeedItem, Sport, Submission } from "@/lib/api/types";
import { submissionDetailOptions, submissionErrorMessage } from "@/lib/hooks/useSubmissions";

export const FEED_PAGE_SIZE = 20;

/** The clip or comment after the viewer's vote changed. */
export function withVote<T extends { helpful_count: number; is_helpful: boolean }>(item: T, on: boolean): T {
  return item.is_helpful === on ? item : { ...item, is_helpful: on, helpful_count: item.helpful_count + (on ? 1 : -1) };
}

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

/** `personId` keeps the clips that person posted or reviewed, `following` those of everyone the viewer follows. */
export function useFeed(userId: string | undefined, { waiting = false, following = false, sport, personId, offset }: { waiting?: boolean; following?: boolean; sport?: Sport; personId?: string; offset: number }) {
  return useQuery({
    queryKey: ["feed", userId, "list", waiting, following, sport, personId, offset] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<FeedItem[]>("/api/v1/feed", { params: { waiting, following, sport, person_id: personId, limit: FEED_PAGE_SIZE, offset }, signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
    refetchOnMount: "always",
  });
}

export function useClip(userId: string | undefined, submissionId: string) {
  return useQuery({
    queryKey: ["feed", userId, "clip", submissionId] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<FeedItem>(`/api/v1/feed/${encodeURIComponent(submissionId)}`, { signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
    refetchOnMount: "always",
  });
}

export function useVoteClip(userId: string, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (on: boolean) => { await apiClient[on ? "put" : "delete"](`/api/v1/feed/${encodeURIComponent(submissionId)}/helpful`); },
    // No refetch: it would sign every picture again and reload them all.
    onSuccess: (_, on) => {
      const vote = (item: FeedItem) => item.submission_id === submissionId ? withVote(item, on) : item;
      queryClient.setQueriesData<FeedItem[]>({ queryKey: ["feed", userId, "list"] }, (items) => items?.map(vote));
      queryClient.setQueryData<FeedItem>(["feed", userId, "clip", submissionId], (item) => item && vote(item));
    },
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

export function deleteErrorMessage(error: unknown): string {
  return isAxiosError(error) && error.response?.status === 409 ? "This clip is still being prepared. Delete it once that is done." : submissionErrorMessage(error);
}

/** Deletes or hides several submissions. One that fails does not stop the others. */
export function useChangeSubmissions(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, change }: { ids: string[]; change: "delete" | "hide" }) => {
      const done: string[] = [];
      let error: unknown = null;
      for (const id of ids) {
        const url = `/api/v1/submissions/${encodeURIComponent(id)}`;
        try {
          await (change === "delete" ? apiClient.delete(url) : apiClient.patch(url, { is_public: false }));
          done.push(id);
        } catch (reason) {
          error = reason;
        }
      }
      return { done, failed: ids.length - done.length, error };
    },
    onSuccess: ({ done }) => {
      for (const id of done) queryClient.removeQueries({ queryKey: submissionDetailOptions(userId, id).queryKey });
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId, "list"] });
      void queryClient.invalidateQueries({ queryKey: ["feed", userId] });
    },
  });
}

export function useUpdateSubmission(userId: string | undefined, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: Partial<Pick<Submission, "title" | "sport" | "is_public" | "is_review_public">>) => {
      const { data } = await apiClient.patch<Submission>(`/api/v1/submissions/${encodeURIComponent(submissionId)}`, change);
      return data;
    },
    onSuccess: (submission) => {
      queryClient.setQueryData(submissionDetailOptions(userId, submissionId).queryKey, submission);
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId, "list"] });
      void queryClient.invalidateQueries({ queryKey: ["feed", userId] });
    },
  });
}
