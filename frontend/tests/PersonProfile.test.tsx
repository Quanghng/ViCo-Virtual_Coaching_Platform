import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { PersonProfile } from "@/app/people/_components/PersonProfile";
import { apiClient } from "@/lib/api/client";
import type { FeedItem, Person, Thanks } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({ user: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));
vi.mock("@/lib/hooks/useCurrentUser", async (original) => ({ ...(await original<object>()), useCurrentUser: mocks.user }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

const coach: Person = { id: "tia", full_name: "Tia Nguyen", role: "COACH", joined_at: "2026-03-05T12:00:00", level: null, goals: null, specialization: "Footwork", bio: "Ten years of doubles.", is_approved: true, is_verified: true, avatar_url: null, is_following: false, can_thank: false, numbers: { reviews: 42, people_helped: 1, clips_posted: null } };
const member: Person = { ...coach, id: "cleo", full_name: "Cleo Martin", role: "MEMBER", level: "Beginner", goals: "Land softly", specialization: null, bio: null, is_approved: false, is_verified: false, numbers: null };
const clip: FeedItem = { submission_id: "s1", media_asset_id: "a1", member_id: "cleo", member_name: "Cleo Martin", coach_id: null, coach_name: null, title: "Smash", is_public: false, is_review_public: false, status: "READY", created_at: "2026-12-29T12:00:00", duration_seconds: 12, thumbnail_url: null, member_avatar_url: null, sport: "BADMINTON", helpful_count: 2, is_helpful: false, comment_count: 1 };

function show(person: Person, viewer: { id: string; role: string }, clips: FeedItem[] = [], { pair = [], thanks = [] }: { pair?: FeedItem[]; thanks?: Thanks[] } = {}) {
  mocks.user.mockReturnValue({ data: viewer });
  vi.mocked(apiClient.get).mockImplementation(async (url) => ({ data: url === "/api/v1/feed" ? clips : url.endsWith("/progress") ? pair : url.endsWith("/thanks") ? thanks : person }));
  render(<QueryClientProvider client={new QueryClient()}><PersonProfile personId={person.id} /></QueryClientProvider>);
}

beforeEach(() => vi.clearAllMocks());

it("shows a coach to a member, who can send them a clip", async () => {
  show(coach, { id: "cleo", role: "MEMBER" });
  expect(await screen.findByRole("heading", { name: "Tia Nguyen" })).toBeTruthy();
  expect(screen.getByText("Coach, Footwork")).toBeTruthy();
  expect(screen.getByText("Verified")).toBeTruthy();
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["42 reviews given", "1 person helped"]);
  expect(screen.getByRole("link", { name: "Send a clip" }).getAttribute("href")).toBe("/submissions?coach=tia");
  expect(vi.mocked(apiClient.get).mock.calls.find(([url]) => url === "/api/v1/feed")![1]!.params).toMatchObject({ person_id: "tia", waiting: false });
});

it("follows and unfollows someone else", async () => {
  vi.mocked(apiClient.put).mockResolvedValue({});
  show(coach, { id: "cleo", role: "MEMBER" });
  fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
  expect(await screen.findByRole("button", { name: "Unfollow" })).toBeTruthy();
  expect(apiClient.put).toHaveBeenCalledWith("/api/v1/people/tia/follow");
});

it("shows members their private clips, and no numbers before the first review", async () => {
  show(member, { id: "cleo", role: "MEMBER" }, [clip]);
  expect(await screen.findByText(/^Private/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Account" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Follow" })).toBeNull();
  expect(screen.queryByText(/reviews? received/)).toBeNull();
  expect(screen.queryByRole("link", { name: "Send a clip" })).toBeNull();
});

it("tells a coach who waits for approval that nobody else sees the page", async () => {
  show({ ...coach, is_approved: false, is_verified: false, numbers: null }, { id: "tia", role: "COACH" });
  expect(await screen.findByText(/Only you see this page/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Edit profile" })).toBeTruthy();
});

it("explains a profile that is not available and asks for no clips", async () => {
  mocks.user.mockReturnValue({ data: { id: "cleo", role: "MEMBER" } });
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
  render(<QueryClientProvider client={new QueryClient()}><PersonProfile personId="gone" /></QueryClientProvider>);
  expect((await screen.findByRole("alert")).textContent).toContain("does not exist");
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});

const publicClips = [{ ...clip, is_public: true }, { ...clip, submission_id: "s2", title: "Drop", is_public: true }, { ...clip, submission_id: "s3", title: "Clear" }];

it("lets members pin two of their public clips", async () => {
  vi.mocked(apiClient.put).mockResolvedValue({});
  show(member, { id: "cleo", role: "MEMBER" }, publicClips);
  fireEvent.click(await screen.findByRole("button", { name: "Choose two clips" }));
  expect(await screen.findByText("Private clips cannot be pinned.")).toBeTruthy();
  const save = screen.getByRole<HTMLButtonElement>("button", { name: "Pin both" });
  fireEvent.click(screen.getByRole("button", { name: "Before: Smash" }));
  // The same clip cannot be both.
  fireEvent.click(screen.getByRole("button", { name: "After: Smash" }));
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Before: Drop" }));
  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Pin both" })).toBeNull());
  expect(apiClient.put).toHaveBeenCalledWith("/api/v1/users/me/progress", { before_id: "s2", after_id: "s1" });
});

it("shows a pinned pair to others without the controls, and nothing without one", async () => {
  show(member, { id: "ben", role: "MEMBER" }, [], { pair: publicClips.slice(0, 2) });
  expect(await screen.findByRole("heading", { name: /^Before,/ })).toBeTruthy();
  expect(screen.getByRole("heading", { name: /^After,/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Unpin" })).toBeNull();
});

it("lets a member the coach reviewed say thanks, and delete it after a second click", async () => {
  const thanks: Thanks[] = [{ author_id: "ben", author_name: "Ben", author_avatar_url: null, content: "Great notes", created_at: "2026-12-29T12:00:00" }];
  vi.mocked(apiClient.put).mockImplementation(async (_, body) => { thanks.unshift({ ...thanks[0], author_id: "cleo", author_name: "Cleo", content: (body as { content: string }).content }); });
  vi.mocked(apiClient.delete).mockResolvedValue({});
  // A new list each time, as from the server.
  show({ ...coach, can_thank: true }, { id: "cleo", role: "MEMBER" }, []);
  const get = vi.mocked(apiClient.get).getMockImplementation()!;
  vi.mocked(apiClient.get).mockImplementation(async (url, config) => url.endsWith("/thanks") ? { data: [...thanks] } : get(url, config));
  fireEvent.change(await screen.findByLabelText("Thank Tia Nguyen"), { target: { value: " Thank you! " } });
  fireEvent.click(screen.getByRole("button", { name: "Say thanks" }));
  await waitFor(() => expect(screen.queryByLabelText("Thank Tia Nguyen")).toBeNull());
  expect(screen.getByText("Thank you!")).toBeTruthy();
  expect(apiClient.put).toHaveBeenCalledWith("/api/v1/people/tia/thanks", { content: "Thank you!" });
  expect(screen.getAllByRole("button", { name: /^Delete/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Delete thank-you from Cleo" }));
  expect(apiClient.delete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Yes, delete it" }));
  await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith("/api/v1/people/tia/thanks/cleo"));
});

it("offers no thank-you form before a review, and lets the coach delete any", async () => {
  show(coach, { id: "tia", role: "COACH" }, [], { thanks: [{ author_id: "ben", author_name: "Ben", author_avatar_url: null, content: "Great notes", created_at: "2026-12-29T12:00:00" }] });
  expect(await screen.findByRole("button", { name: "Delete thank-you from Ben" })).toBeTruthy();
  expect(screen.queryByLabelText(/^Thank /)).toBeNull();
});
