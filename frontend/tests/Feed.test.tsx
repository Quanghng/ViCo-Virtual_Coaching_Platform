import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { Feed } from "@/app/feed/_components/Feed";
import { apiClient } from "@/lib/api/client";
import type { FeedItem } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({ user: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: mocks.user }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock("@/app/submissions/_components/MediaPlayer", () => ({ MediaPlayer: ({ assetId }: { assetId: string }) => <div data-testid="player">{assetId}</div> }));

const clip = (n: number): FeedItem => ({ submission_id: `s${n}`, media_asset_id: `a${n}`, member_id: `m${n}`, member_name: `Member ${n}`, coach_id: null, coach_name: null, is_public: true, is_review_public: false, status: "READY", title: `Clip ${n}`, created_at: "2026-12-29T12:00:00", duration_seconds: 12, thumbnail_url: null, member_avatar_url: null, sport: "BADMINTON", helpful_count: 2, is_helpful: false, comment_count: 1 });

function show(role: string) {
  mocks.user.mockReturnValue({ data: { id: "m1", role } });
  render(<QueryClientProvider client={new QueryClient()}><Feed /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue({ data: [clip(1), clip(2)] });
});

it("plays one clip at a time and offers members no claim", async () => {
  show("MEMBER");
  fireEvent.click(await screen.findByRole("button", { name: "Play Clip 1" }));
  expect(screen.getByTestId("player").textContent).toBe("a1");
  fireEvent.click(screen.getByRole("button", { name: "Play Clip 2" }));
  expect(screen.getByTestId("player").textContent).toBe("a2");
  expect(screen.getByText("you")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Give feedback/ })).toBeNull();
});

it("opens the submission after a coach picks a clip", async () => {
  vi.mocked(apiClient.post).mockResolvedValue({ data: { id: "s2" } });
  show("COACH");
  fireEvent.click(await screen.findByRole("button", { name: "Give feedback on Clip 2" }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/submissions/s2"));
  expect(apiClient.post).toHaveBeenCalledWith("/api/v1/feed/s2/claim");
});

it("shows who picked a clip and lets coaches see more than the waiting ones", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: [{ ...clip(2), coach_id: "c", coach_name: "Tia", status: "REVIEWED" }, clip(3)] });
  show("COACH");
  expect(await screen.findByText("Tia")).toBeTruthy();
  expect(screen.getByText(/Reviewed by/)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /Give feedback/ })).toHaveLength(1);
  const params = () => vi.mocked(apiClient.get).mock.lastCall![1]!.params as { waiting: boolean };
  expect(params().waiting).toBe(true);
  fireEvent.click(screen.getByLabelText("Only clips waiting for a coach"));
  await waitFor(() => expect(params().waiting).toBe(false));
});

it("votes without reloading the feed, and links to the comments and the sport", async () => {
  vi.mocked(apiClient.put).mockResolvedValue({});
  vi.mocked(apiClient.delete).mockResolvedValue({});
  show("MEMBER");
  fireEvent.click(await screen.findByRole("button", { name: "Helpful 2 for Clip 1" }));
  fireEvent.click(await screen.findByRole("button", { name: "Helpful 3 for Clip 1", pressed: true }));
  expect(await screen.findByRole("button", { name: "Helpful 2 for Clip 1", pressed: false })).toBeTruthy();
  expect(apiClient.put).toHaveBeenCalledWith("/api/v1/feed/s1/helpful");
  expect(apiClient.delete).toHaveBeenCalledWith("/api/v1/feed/s1/helpful");
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: "1 comment on Clip 1" }).getAttribute("href")).toBe("/feed/s1");
  expect(screen.getAllByRole("link", { name: "Badminton" }).at(-1)!.getAttribute("href")).toBe("/feed?sport=BADMINTON");
});

it("goes back to the first page when a filter changes", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: Array.from({ length: 20 }, (_, n) => clip(n + 1)) });
  show("MEMBER");
  const params = () => vi.mocked(apiClient.get).mock.lastCall![1]!.params;
  fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
  await waitFor(() => expect(params()).toMatchObject({ offset: 20, following: false }));
  fireEvent.click(screen.getByLabelText("Following"));
  await waitFor(() => expect(params()).toMatchObject({ offset: 0, following: true }));
});

it("explains a lost claim and reloads the feed", async () => {
  vi.mocked(apiClient.post).mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  show("COACH");
  fireEvent.click(await screen.findByRole("button", { name: "Give feedback on Clip 2" }));
  expect((await screen.findByRole("alert")).textContent).toContain("no longer in the feed");
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(2));
  expect(mocks.push).not.toHaveBeenCalled();
});
