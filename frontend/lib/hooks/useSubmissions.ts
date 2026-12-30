"use client";

import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { Submission, SubmissionCreate, SubmissionStatus } from "@/lib/api/types";

export const SUBMISSION_PAGE_SIZE = 20;
export const SUBMISSION_POLL_MS = 5_000;
export const submissionStatusLabels: Record<SubmissionStatus, string> = {
  DRAFT: "Draft",
  PENDING: "Awaiting upload",
  UPLOADED: "Queued",
  TRANSCODING: "Processing",
  READY: "Ready for review",
  FAILED: "Failed",
  REVIEWED: "Reviewed",
};

export function submissionErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403: return "You do not have permission to perform this action.";
      case 404: return "Submission not found or access unavailable.";
      case 409: return "This submission already has an upload reserved.";
      case 413: return "The file is too large or would exceed your storage quota.";
      case 422: return "Check the title and choose an available coach.";
    }
  }
  return rateLimitMessage(error) ?? "Could not reach the service. Please try again.";
}

export function stopPolling(error: Error | null): boolean {
  return isAxiosError(error) && [401, 403, 404, 422].includes(error.response?.status ?? 0);
}

export function submissionListOptions(userId: string | undefined, status: SubmissionStatus | "", offset: number) {
  return queryOptions({
    queryKey: ["submissions", userId, "list", status, offset] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Submission[]>("/api/v1/submissions", {
        params: { ...(status ? { status } : {}), limit: SUBMISSION_PAGE_SIZE, offset },
        signal,
      });
      return data;
    },
    enabled: !!userId,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) => stopPolling(query.state.error) ? false : SUBMISSION_POLL_MS,
  });
}

export function submissionDetailOptions(userId: string | undefined, submissionId: string) {
  return queryOptions({
    queryKey: ["submissions", userId, "detail", submissionId] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<Submission>(`/api/v1/submissions/${encodeURIComponent(submissionId)}`, { signal });
      return data;
    },
    enabled: !!userId && !!submissionId,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: (query) => {
      if (stopPolling(query.state.error)) return false;
      const status = query.state.data?.status;
      return status && ["READY", "FAILED", "REVIEWED"].includes(status) ? false : SUBMISSION_POLL_MS;
    },
  });
}

export function useSubmissions(userId: string | undefined, status: SubmissionStatus | "", offset: number) {
  return useQuery(submissionListOptions(userId, status, offset));
}

export function useSubmission(userId: string | undefined, submissionId: string) {
  return useQuery(submissionDetailOptions(userId, submissionId));
}

export function useCreateSubmission(userId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: SubmissionCreate) => {
      const { data } = await apiClient.post<Submission>("/api/v1/submissions", input);
      return data;
    },
    onSuccess: (submission) => {
      queryClient.setQueryData(submissionDetailOptions(userId, submission.id).queryKey, submission);
      void queryClient.invalidateQueries({ queryKey: ["submissions", userId] });
    },
  });
}