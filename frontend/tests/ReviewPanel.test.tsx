import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReviewPanel } from "@/app/submissions/_components/ReviewPanel";
import { apiClient } from "@/lib/api/client";
import type { User } from "@/lib/api/types";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

const trainer: User = {
  id: "trainer", email: "trainer@example.com", full_name: null, role: "TRAINER", is_active: true,
};
const client: User = {
  id: "client", email: "client@example.com", full_name: null, role: "CLIENT", is_active: true,
};

function renderPanel(user: User = trainer, status = "READY") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ReviewPanel submissionId="submission" submissionStatus={status} trainerId="trainer" user={user} />
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  vi.mocked(apiClient.post).mockResolvedValue({
    data: {
      id: "review", submission_id: "submission", trainer_id: "trainer", feedback: "Keep your hips level.",
      annotations: [{ id: "annotation", timestamp_seconds: 2.5, content: "Drive through the foot.", created_at: "2026-09-21T00:00:00Z" }],
      created_at: "2026-09-21T00:00:00Z", updated_at: "2026-09-21T00:00:00Z",
    },
  });
});

describe("ReviewPanel", () => {
  it("lets the assigned trainer add annotations and submit feedback", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Feedback")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Keep your hips level." } });
    fireEvent.change(screen.getByLabelText("Time (seconds)"), { target: { value: "2.5" } });
    fireEvent.change(screen.getByLabelText("Annotation"), { target: { value: "Drive through the foot." } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    // An added annotation can still be corrected before submitting.
    fireEvent.change(screen.getByLabelText("Time of annotation 1 (seconds)"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit review" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/api/v1/reviews", {
      submission_id: "submission",
      feedback: "Keep your hips level.",
      annotations: [{ timestamp_seconds: 3, content: "Drive through the foot." }],
    }));
  });

  it("does not show the composer to a client", async () => {
    renderPanel(client);
    await waitFor(() => expect(screen.getByText("No review has been submitted yet.")).toBeTruthy());
    expect(screen.queryByLabelText("Feedback")).toBeNull();
  });

  it("renders a persisted review and annotations", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: {
      id: "review", submission_id: "submission", trainer_id: "trainer", feedback: "Keep your hips level.",
      annotations: [{ id: "annotation", timestamp_seconds: 2.5, content: "Drive through the foot.", created_at: "2026-09-21T00:00:00Z" }],
      created_at: "2026-09-21T00:00:00Z", updated_at: "2026-09-21T00:00:00Z",
    } });
    renderPanel(client, "REVIEWED");
    await waitFor(() => expect(screen.getByText("Keep your hips level.")).toBeTruthy());
    expect(screen.getByText("2.5s")).toBeTruthy();
    expect(screen.getByText("Drive through the foot.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit review" })).toBeNull();
  });

  it("lets the assigned trainer edit a submitted review", async () => {
    const { data: review } = await apiClient.post("");
    vi.mocked(apiClient.get).mockResolvedValue({ data: review });
    vi.mocked(apiClient.put).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ data: { ...review, feedback: "Edited feedback" } });
    renderPanel(trainer, "REVIEWED");

    fireEvent.click(await screen.findByRole("button", { name: "Edit review" }));
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Discarded" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Keep your hips level.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit review" }));
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Edited feedback" } });
    fireEvent.change(screen.getByLabelText("Time of annotation 1 (seconds)"), { target: { value: "4.5" } });
    fireEvent.change(screen.getByLabelText("Text of annotation 1"), { target: { value: "Edited note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // A failed save keeps the form and what was typed.
    expect((await screen.findByRole("alert")).textContent).toContain("save the review");
    expect(screen.getByDisplayValue("Edited note")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Edited feedback")).toBeTruthy();
    expect(screen.queryByLabelText("Feedback")).toBeNull();
    expect(apiClient.put).toHaveBeenLastCalledWith("/api/v1/reviews/submission", {
      feedback: "Edited feedback",
      annotations: [{ timestamp_seconds: 4.5, content: "Edited note" }],
    });
  });

  it("keeps an unsent draft when live updates refetch the review", async () => {
    const queryClient = renderPanel();
    fireEvent.change(await screen.findByLabelText("Feedback"), { target: { value: "Half-written" } });
    await act(() => queryClient.invalidateQueries({ queryKey: ["reviews"] }));
    vi.mocked(apiClient.get).mockRejectedValue(new Error("offline"));
    await act(() => queryClient.invalidateQueries({ queryKey: ["reviews"] }));
    expect(screen.getByDisplayValue("Half-written")).toBeTruthy();
  });
});