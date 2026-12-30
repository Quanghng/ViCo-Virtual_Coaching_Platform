import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReviewPanel } from "@/app/submissions/_components/ReviewPanel";
import { apiClient } from "@/lib/api/client";
import type { User } from "@/lib/api/types";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() } }));

const coach: User = {
  id: "coach", email: "coach@example.com", full_name: null, role: "COACH", is_active: true,
};
const member: User = {
  id: "member", email: "member@example.com", full_name: null, role: "MEMBER", is_active: true,
};

let video: HTMLVideoElement;
let actions: HTMLDivElement;

function renderPanel(user: User = coach, status = "READY") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ReviewPanel submissionId="submission" submissionStatus={status} coachId="coach" user={user} video={video} playerActions={actions} />
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  video = document.createElement("video");
  video.scrollIntoView = vi.fn();
  video.pause = vi.fn();
  actions = document.createElement("div");
  document.body.replaceChildren(video, actions);
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  vi.mocked(apiClient.post).mockResolvedValue({
    data: {
      id: "review", submission_id: "submission", coach_id: "coach", feedback: "Keep your hips level.",
      annotations: [{ id: "annotation", timestamp_seconds: 2.5, content: "Drive through the foot.", shapes: [], created_at: "2026-09-21T00:00:00Z" }],
      created_at: "2026-09-21T00:00:00Z", updated_at: "2026-09-21T00:00:00Z",
    },
  });
});

describe("ReviewPanel", () => {
  it("lets the assigned coach add annotations and submit feedback", async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByLabelText("Feedback")).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Keep your hips level." } });
    video.currentTime = 2.5;
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    fireEvent.change(screen.getByLabelText("Annotation"), { target: { value: "Drive through the foot." } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    // An added annotation can still be corrected before submitting.
    fireEvent.change(screen.getByLabelText("Time of annotation 1"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit review" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/api/v1/reviews", {
      submission_id: "submission",
      feedback: "Keep your hips level.",
      annotations: [{ timestamp_seconds: 3, content: "Drive through the foot.", shapes: [] }],
    }));
  });

  it("reuses the note at the current time and drops one left empty", async () => {
    renderPanel();
    const timeFields = () => screen.queryAllByLabelText(/^Time of annotation/).map((field) => (field as HTMLInputElement).value);
    video.currentTime = 2.52;
    fireEvent.click(await screen.findByRole("button", { name: "Add note" }));
    fireEvent.change(screen.getByLabelText("Annotation"), { target: { value: "Hips" } });
    // Opening another moment keeps the written note, and that one is left empty.
    video.currentTime = 4;
    fireEvent.click(screen.getByRole("button", { name: /(Add|Edit) note/ }));
    expect(timeFields()).toEqual(["0:02.5", "0:04.0"]);
    video.currentTime = 2.5;
    fireEvent.click(screen.getByRole("button", { name: /(Add|Edit) note/ }));
    expect(timeFields()).toEqual(["0:02.5"]);
    expect(screen.getByLabelText<HTMLTextAreaElement>("Annotation").value).toBe("Hips");
    // Cancelling a drawing leaves no empty note either.
    video.currentTime = 6;
    fireEvent.click(screen.getByRole("button", { name: "Draw" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel drawing" }));
    expect(timeFields()).toEqual(["0:02.5"]);
  });

  it("starts editing a submitted review from the player", async () => {
    const { data: review } = await apiClient.post("");
    vi.mocked(apiClient.get).mockResolvedValue({ data: review });
    video.currentTime = 2.5;
    renderPanel(coach, "REVIEWED");
    fireEvent.click(await screen.findByRole("button", { name: "Edit note" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Annotation").value).toBe("Drive through the foot.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  });

  it("saves a submitted review when a note is done, without half-typed feedback", async () => {
    const { data: review } = await apiClient.post("");
    vi.mocked(apiClient.get).mockResolvedValue({ data: review });
    vi.mocked(apiClient.put).mockReset();
    vi.mocked(apiClient.put).mockRejectedValueOnce(new Error("offline")).mockImplementation(async (_url, body) => ({ data: { ...review, ...(body as object) } }));
    video.currentTime = 2.5;
    renderPanel(coach, "REVIEWED");
    const done = () => fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit note" }));
    done();
    expect(apiClient.put).not.toHaveBeenCalled(); // nothing changed

    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Half-typ" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit note" }));
    fireEvent.change(screen.getByLabelText("Annotation"), { target: { value: "Push" } });
    done();
    expect((await screen.findByRole("alert")).textContent).toContain("save the review");
    // The note is still there, and Done tries again.
    fireEvent.click(screen.getByRole("button", { name: "Edit note" }));
    done();
    expect(await screen.findByText("Note saved.")).toBeTruthy();
    expect(apiClient.put).toHaveBeenCalledTimes(2);
    expect(apiClient.put).toHaveBeenLastCalledWith("/api/v1/reviews/submission", {
      feedback: "Keep your hips level.",
      annotations: [{ timestamp_seconds: 2.5, content: "Push", shapes: [] }],
    });
    // Still editing, with the feedback as typed.
    expect(screen.getByDisplayValue("Half-typ")).toBeTruthy();
  });

  it("does not show the composer to a member", async () => {
    renderPanel(member);
    await waitFor(() => expect(screen.getByText("No review has been submitted yet.")).toBeTruthy());
    expect(screen.queryByLabelText("Feedback")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add note" })).toBeNull();
  });

  it("renders a persisted review and annotations", async () => {
    vi.mocked(apiClient.get).mockResolvedValue({ data: {
      id: "review", submission_id: "submission", coach_id: "coach", feedback: "Keep your hips level.",
      annotations: [{ id: "annotation", timestamp_seconds: 2.5, content: "Drive through the foot.", shapes: [], created_at: "2026-09-21T00:00:00Z" }],
      created_at: "2026-09-21T00:00:00Z", updated_at: "2026-09-21T00:00:00Z",
    } });
    renderPanel(member, "REVIEWED");
    await waitFor(() => expect(screen.getByText("Keep your hips level.")).toBeTruthy());
    expect(screen.getByText("0:02.5")).toBeTruthy();
    expect(screen.getByText("Drive through the foot.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit review" })).toBeNull();
  });

  it("lets the assigned coach edit a submitted review", async () => {
    const { data: review } = await apiClient.post("");
    vi.mocked(apiClient.get).mockResolvedValue({ data: review });
    vi.mocked(apiClient.put).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ data: { ...review, feedback: "Edited feedback" } });
    renderPanel(coach, "REVIEWED");

    fireEvent.click(await screen.findByRole("button", { name: "Edit review" }));
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Discarded" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Keep your hips level.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit review" }));
    fireEvent.change(screen.getByLabelText("Feedback"), { target: { value: "Edited feedback" } });
    fireEvent.change(screen.getByLabelText("Time of annotation 1"), { target: { value: "4.5" } });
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
      annotations: [{ timestamp_seconds: 4.5, content: "Edited note", shapes: [] }],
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