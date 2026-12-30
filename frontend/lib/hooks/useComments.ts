"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { Comment } from "@/lib/api/types";
import { withVote } from "@/lib/hooks/useFeed";

export const COMMENT_PAGE_SIZE = 20;

export function commentErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 404: return "This clip or comment is no longer available.";
      case 422: return "Write a comment of up to 2000 characters.";
    }
  }
  return rateLimitMessage(error) ?? "Could not reach the service. Please try again.";
}

export function useComments(userId: string | undefined, submissionId: string, offset: number) {
  return useQuery({
    queryKey: ["comments", userId, submissionId, offset] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Comment[]>(`/api/v1/feed/${encodeURIComponent(submissionId)}/comments`, { params: { limit: COMMENT_PAGE_SIZE, offset }, signal });
      return data;
    },
    enabled: !!userId,
    retry: false,
    refetchOnMount: "always",
  });
}

/** Reloads the comments and the clip's comment count. */
function useReload(userId: string, submissionId: string) {
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["comments", userId, submissionId] }),
    queryClient.invalidateQueries({ queryKey: ["feed", userId, "clip", submissionId] }),
  ]);
}

export function useAddComment(userId: string, submissionId: string) {
  return useMutation({
    mutationFn: async (input: { content: string; parent_id: string | null }) => { await apiClient.post(`/api/v1/feed/${encodeURIComponent(submissionId)}/comments`, input); },
    onSuccess: useReload(userId, submissionId),
  });
}

export function useDeleteComment(userId: string, submissionId: string) {
  return useMutation({
    mutationFn: async (commentId: string) => { await apiClient.delete(`/api/v1/comments/${encodeURIComponent(commentId)}`); },
    onSuccess: useReload(userId, submissionId),
  });
}

export function useVoteComment(userId: string, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, on }: { id: string; on: boolean }) => { await apiClient[on ? "put" : "delete"](`/api/v1/comments/${encodeURIComponent(id)}/helpful`); },
    onSuccess: (_, { id, on }) => {
      const vote = (comment: Comment) => comment.id === id ? withVote(comment, on) : comment;
      queryClient.setQueriesData<Comment[]>({ queryKey: ["comments", userId, submissionId] }, (comments) =>
        comments?.map((comment) => ({ ...vote(comment), replies: comment.replies.map(vote) })));
    },
  });
}
