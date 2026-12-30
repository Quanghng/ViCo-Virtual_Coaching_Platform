"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import type { Review, ReviewCreate, ReviewUpdate } from "@/lib/api/types";

export function reviewQueryKey(userId: string | undefined, submissionId: string) {
  return ["reviews", userId, submissionId] as const;
}

export function reviewErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403: return "You do not have permission to view this review.";
      case 404: return "No review has been submitted yet.";
      case 409: return "This submission is no longer ready for review.";
      case 422: return "Check the feedback and annotation values.";
    }
  }
  return "Could not load or save the review.";
}

/** `data` is null while no review exists, so a refetch never resets the page to "loading". */
export function useReview(userId: string | undefined, submissionId: string) {
  return useQuery({
    queryKey: reviewQueryKey(userId, submissionId),
    queryFn: async ({ signal }) => {
      try {
        const { data } = await apiClient.get<Review>(
          `/api/v1/reviews/${encodeURIComponent(submissionId)}`,
          { signal },
        );
        return data;
      } catch (error) {
        if (isAxiosError(error) && error.response?.status === 404) return null;
        throw error;
      }
    },
    enabled: !!userId && !!submissionId,
    retry: false,
  });
}

export function useCreateReview(userId: string | undefined, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ReviewCreate) => {
      const { data } = await apiClient.post<Review>("/api/v1/reviews", input);
      return data;
    },
    onSuccess: (review) => {
      queryClient.setQueryData(reviewQueryKey(userId, submissionId), review);
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId] });
    },
  });
}

export function useUpdateReview(userId: string | undefined, submissionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // One save at a time, or an older list of notes could arrive last and win.
    scope: { id: `review-${submissionId}` },
    mutationFn: async (input: ReviewUpdate) => {
      const { data } = await apiClient.put<Review>(
        `/api/v1/reviews/${encodeURIComponent(submissionId)}`,
        input,
      );
      return data;
    },
    onSuccess: (review) => {
      queryClient.setQueryData(reviewQueryKey(userId, submissionId), review);
    },
  });
}
