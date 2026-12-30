import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import type { Submission, SubmissionStatus } from "@/lib/api/types";
import { SUBMISSION_POLL_MS, submissionDetailOptions, submissionListOptions, useCreateSubmission, useSubmission, useSubmissions } from "@/lib/hooks/useSubmissions";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

const clients: QueryClient[] = [];
afterEach(() => clients.splice(0).forEach((client) => client.clear()));

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

describe("submission queries", () => {
  it("sends status and pagination to the role-scoped backend list", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: [] });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSubmissions("coach-id", "READY", 20), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiClient.get).toHaveBeenCalledWith("/api/v1/submissions", expect.objectContaining({
      params: { status: "READY", limit: 20, offset: 20 }, signal: expect.any(AbortSignal),
    }));
  });

  it("does not fetch without an authenticated user", () => {
    const { wrapper } = setup();
    renderHook(() => useSubmissions(undefined, "", 0), { wrapper });
    expect(apiClient.get).not.toHaveBeenCalled();
  });

  it("isolates cached lists and details between accounts", () => {
    expect(submissionListOptions("member", "", 0).queryKey).not.toEqual(submissionListOptions("coach", "", 0).queryKey);
    expect(submissionDetailOptions("member", "id").queryKey).not.toEqual(submissionDetailOptions("coach", "id").queryKey);
  });

  it.each<SubmissionStatus>(["DRAFT", "PENDING", "UPLOADED", "TRANSCODING", "READY", "FAILED", "REVIEWED"])("uses the polling policy for %s", (status) => {
    const { client } = setup();
    const options = submissionDetailOptions("user", "id");
    client.setQueryData(options.queryKey, { status } as Submission);
    const query = client.getQueryCache().build<Submission, Error, Submission, readonly ["submissions", string | undefined, "detail", string]>(client, options);
    expect(typeof options.refetchInterval).toBe("function");
    if (typeof options.refetchInterval === "function") {
      expect(options.refetchInterval(query)).toBe(["READY", "FAILED", "REVIEWED"].includes(status) ? false : SUBMISSION_POLL_MS);
    }
  });

  it("recovers persisted detail on mount and invalidation without SSE data", async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({ data: { id: "id", status: "TRANSCODING" } })
      .mockResolvedValue({ data: { id: "id", status: "READY" } });
    const { wrapper, client } = setup();
    const { result } = renderHook(() => useSubmission("user", "id"), { wrapper });
    await waitFor(() => expect(result.current.data?.status).toBe("TRANSCODING"));
    await act(async () => { await client.invalidateQueries({ queryKey: ["submissions"] }); });
    await waitFor(() => expect(result.current.data?.status).toBe("READY"));
  });

  it.each([401, 403, 404, 422, 500, undefined])("uses the recovery polling policy after HTTP %s", (status) => {
    const { client } = setup();
    const options = submissionDetailOptions("user", "id");
    const query = client.getQueryCache().build<Submission, Error, Submission, readonly ["submissions", string | undefined, "detail", string]>(client, options);
    query.setState({ error: Object.assign(new Error("Request failed"), { isAxiosError: true, response: status ? { status } : undefined }) });
    if (typeof options.refetchInterval === "function") {
      expect(options.refetchInterval(query)).toBe(status && [401, 403, 404, 422].includes(status) ? false : SUBMISSION_POLL_MS);
    }
  });

  it("creates a draft and caches its detail", async () => {
    const submission = { id: "id", status: "DRAFT" } as Submission;
    vi.mocked(apiClient.post).mockResolvedValue({ data: submission });
    const { wrapper, client } = setup();
    const { result } = renderHook(() => useCreateSubmission("member"), { wrapper });
    const input = { coach_id: "coach", title: "Squat review", sport: "BADMINTON" as const };
    await act(async () => { await result.current.mutateAsync(input); });
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/submissions", input);
    expect(client.getQueryData(submissionDetailOptions("member", "id").queryKey)).toEqual(submission);
  });
});