import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import { angleDegrees } from "@/app/submissions/_components/ClipDrawing";
import { formatTime, parseTime } from "@/app/submissions/_components/clipTime";
import { ReviewPanel } from "@/app/submissions/_components/ReviewPanel";
import { layoutMarkers, Timeline } from "@/app/submissions/_components/Timeline";
import { apiClient } from "@/lib/api/client";
import type { User } from "@/lib/api/types";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

let video: HTMLVideoElement;
let actions: HTMLDivElement;
beforeEach(() => {
  video = document.createElement("video");
  Object.defineProperty(video, "duration", { value: 18 });
  video.scrollIntoView = vi.fn();
  video.pause = vi.fn();
  actions = document.createElement("div");
  document.body.replaceChildren(video, actions);
});

function renderReview(role: User["role"], onDraftTimes?: (times: number[] | null) => void) {
  const user = { id: role === "COACH" ? "coach" : "member", role } as User;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewPanel submissionId="s" submissionStatus="READY" coachId="coach" user={user} video={video} playerActions={actions} onDraftTimes={onDraftTimes} />
    </QueryClientProvider>,
  );
}

it("formats and parses times", () => {
  expect([0, 2.5, 59.96, 62.5].map(formatTime)).toEqual(["0:00.0", "0:02.5", "1:00.0", "1:02.5"]);
  expect(["0:02.5", "1:02.5", "2.5", "2,5", " 75 ", "0:7"].map(parseTime)).toEqual([2.5, 62.5, 2.5, 2.5, 75, 7]);
  expect(["", "abc", "-1", "0:75", "1:", "1:2:3", "1e9"].map(parseTime)).toEqual(Array(7).fill(null));
});

it("keeps markers on one row unless their labels would overlap", () => {
  expect(layoutMarkers([10, 2, 2.5, 2], 20, 640).map(({ time, row }) => [time, row])).toEqual([[2, 0], [2.5, 1], [10, 0]]);
  // Labels at either end stay inside the ruler.
  expect(layoutMarkers([0, 25], 20, 640).map(({ tick, left }) => [tick, left])).toEqual([[0, 0], [640, 576]]);
});

it("seeks from a marker and marks the note being played", () => {
  render(<Timeline video={video} times={[2.5, 11]} />);
  const [first, second] = screen.getAllByRole("button");
  fireEvent.click(second);
  expect(video.currentTime).toBe(11);
  act(() => { video.dispatchEvent(new Event("seeking")); });
  expect(second.getAttribute("aria-current")).toBe("true");
  expect(first.getAttribute("aria-current")).toBeNull();
});

it("fills an annotation's time from the player", async () => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  vi.mocked(apiClient.post).mockReturnValue(new Promise(() => {}));
  const onDraftTimes = vi.fn();
  renderReview("COACH", onDraftTimes);
  fireEvent.change(await screen.findByLabelText("Feedback"), { target: { value: "Good" } });
  video.currentTime = 6.84;
  fireEvent.click(screen.getByRole("button", { name: "Add note" }));
  expect(screen.getByLabelText<HTMLInputElement>("Time").value).toBe("0:06.8");
  // A note without text blocks submitting: its field in the form is required.
  fireEvent.click(screen.getByRole("button", { name: "Submit review" }));
  expect(apiClient.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Annotation"), { target: { value: "Chest up" } });

  expect(onDraftTimes).toHaveBeenLastCalledWith([6.8]);
  video.currentTime = 7.2;
  fireEvent.click(screen.getByRole("button", { name: "Set annotation 1 to the current time" }));
  fireEvent.click(screen.getByRole("button", { name: "Submit review" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/api/v1/reviews", {
    submission_id: "s", feedback: "Good", annotations: [{ timestamp_seconds: 7.2, content: "Chest up", shapes: [] }],
  }));
});

it("seeks the video from an annotation", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: {
    feedback: "Good", created_at: "2026-09-21T00:00:00Z", annotations: [{ id: "a", timestamp_seconds: 2.5, content: "Heels down", shapes: [{ tool: "text", points: [[0.5, 0.5]], text: "Hip" }] }],
  } });
  renderReview("MEMBER");
  fireEvent.click(await screen.findByRole("button", { name: "0:02.5" }));
  expect(video.currentTime).toBe(2.5);
  expect(video.scrollIntoView).toHaveBeenCalled();
  expect(video.pause).toHaveBeenCalled();

  // The drawing belongs to the note: up at its moment, gone before and well after it.
  const moveTo = (time: number) => act(() => { video.currentTime = time; video.dispatchEvent(new Event("seeking")); });
  moveTo(2.5);
  expect(screen.getByRole("img", { name: "Drawing on the clip: Hip" })).toBeTruthy();
  expect(screen.getByRole("note").textContent).toBe("Heels down");
  for (const time of [1, 6]) {
    moveTo(time);
    expect(screen.queryByRole("img", { name: /Drawing on the clip/ })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
  }
});

it("measures the smaller angle at the corner", () => {
  expect(angleDegrees([[0, 100], [0, 0], [100, 0]])).toBe(90);
  // Either side of the direction where atan2 jumps from 180 to -180.
  expect(angleDegrees([[-100, 100], [0, 0], [-100, -100]])).toBe(90);
  expect(angleDegrees([[-100, 0], [0, 0], [100, 0]])).toBe(180);
});
