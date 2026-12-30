import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { Clip } from "@/app/feed/_components/Clip";
import { apiClient } from "@/lib/api/client";
import type { Comment, FeedItem } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({ user: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/hooks/useCurrentUser", async (original) => ({ ...(await original<object>()), useCurrentUser: mocks.user }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock("@/app/submissions/_components/MediaPlayer", () => ({ MediaPlayer: () => <div data-testid="player" /> }));

const clip: FeedItem = { submission_id: "s1", media_asset_id: "a1", member_id: "cleo", member_name: "Cleo", member_avatar_url: null, coach_id: null, coach_name: null, title: "Smash", sport: null, is_public: true, is_review_public: false, status: "READY", created_at: "2026-12-29T12:00:00", duration_seconds: 12, thumbnail_url: null, helpful_count: 0, is_helpful: false, comment_count: 3 };
const comment = (id: string, name: string, role: Comment["author"]["role"], replies: Comment[] = []): Comment => ({ id, author: { id: name.toLowerCase(), full_name: name, role, avatar_url: null }, content: `Text ${id}`, created_at: "2026-12-29T12:00:00", helpful_count: 0, is_helpful: false, replies });
const comments = [comment("c1", "Tia", "COACH", [comment("c2", "Ben", "MEMBER")]), comment("c3", "Nora", null)];

function show(id: string, role = "MEMBER") {
  mocks.user.mockReturnValue({ data: { id, role } });
  render(<QueryClientProvider client={new QueryClient()}><Clip submissionId="s1" /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockImplementation(async (url) => ({ data: url.endsWith("/comments") ? comments : clip }));
  for (const method of [apiClient.post, apiClient.put, apiClient.delete]) vi.mocked(method).mockResolvedValue({});
});

it("labels approved coaches, and links only to people with a profile", async () => {
  show("ben");
  const tia = (await screen.findByText("Text c1")).closest("li")!;
  expect(within(tia).getByText("Coach")).toBeTruthy();
  expect(within(tia).getByRole("link", { name: "Tia" }).getAttribute("href")).toBe("/people/tia");
  expect(screen.queryByRole("link", { name: "Nora" })).toBeNull();
  // Replies take no replies, and people delete only their own.
  expect(screen.getAllByRole("button", { name: /^Reply to/ })).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: /^Delete/ }).map((button) => button.textContent)).toEqual(["Delete comment from Ben"]);
});

it("comments, replies and votes on a reply", async () => {
  show("ben");
  await screen.findByText("Text c1");
  fireEvent.change(screen.getByLabelText("Your comment"), { target: { value: " Nice " } });
  fireEvent.click(screen.getByRole("button", { name: "Comment" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith("/api/v1/feed/s1/comments", { content: "Nice", parent_id: null }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("Your comment").value).toBe(""));
  fireEvent.click(screen.getByRole("button", { name: "Reply to Tia" }));
  fireEvent.change(screen.getByLabelText("Reply to Tia"), { target: { value: "Thanks" } });
  fireEvent.click(screen.getByRole("button", { name: "Send reply" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith("/api/v1/feed/s1/comments", { content: "Thanks", parent_id: "c1" }));
  fireEvent.click(screen.getByRole("button", { name: "Helpful for comment from Ben" }));
  expect(await screen.findByRole("button", { name: "Helpful 1 for comment from Ben", pressed: true })).toBeTruthy();
  expect(apiClient.put).toHaveBeenCalledWith("/api/v1/comments/c2/helpful");
});

it("lets the clip's member delete any comment, after a second click", async () => {
  show("cleo");
  await screen.findByText("Text c1");
  expect(screen.getAllByRole("button", { name: /^Delete/ })).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Delete comment from Tia" }));
  expect(apiClient.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Yes, delete it and its replies" }));
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith("/api/v1/comments/c1"));
});

it("shows the review with its notes only while the member shares it", async () => {
  const review = { id: "r", submission_id: "s1", coach_id: "tia", feedback: "Keep the elbow high.", annotations: [{ id: "n", timestamp_seconds: 2.5, content: "Here", shapes: [], created_at: "" }], created_at: "2026-12-29T12:00:00", updated_at: "" };
  let shared = false;
  vi.mocked(apiClient.get).mockImplementation(async (url) => ({ data: url.endsWith("/comments") ? comments : url.startsWith("/api/v1/reviews") ? review : { ...clip, coach_id: "tia", coach_name: "Tia", status: "REVIEWED", is_review_public: shared } }));
  show("ben");
  await screen.findByRole("button", { name: "Play Smash" });
  expect(vi.mocked(apiClient.get).mock.calls.some(([url]) => url.startsWith("/api/v1/reviews"))).toBe(false);
  cleanup();
  shared = true;
  show("ben");
  expect(await screen.findByText("Keep the elbow high.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "0:02.5" })).toBeTruthy();
  expect(screen.getByTestId("player")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Edit review" })).toBeNull();
});
