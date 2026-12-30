import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SubmissionList } from "@/app/submissions/_components/SubmissionList";
import { SubmissionDetail } from "@/app/submissions/_components/SubmissionDetail";
import type { Submission, User } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  update: vi.fn(), change: vi.fn(), clip: vi.fn(), release: vi.fn(), user: vi.fn(), list: vi.fn(), detail: vi.fn(), create: vi.fn(), push: vi.fn(), upload: vi.fn(), coaches: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: mocks.user }));
vi.mock("@/lib/hooks/useReview", () => ({
  useReview: () => ({ isPending: false, isLoadingError: false, data: null }),
  useCreateReview: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  useUpdateReview: () => ({ mutate: vi.fn(), isPending: false }),
  reviewErrorMessage: () => "No review has been submitted yet.",
}));
vi.mock("@/lib/hooks/useMessages", () => ({
  useMessages: () => ({ isPending: false, isError: false, data: [] }),
  usePostMessage: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  messageErrorMessage: () => "",
}));
vi.mock("@/lib/hooks/useSubmissions", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/hooks/useSubmissions")>(),
  useSubmissions: mocks.list, useSubmission: mocks.detail, useCreateSubmission: mocks.create,
}));
vi.mock("@/lib/hooks/useFeed", () => ({
  useUpdateSubmission: () => ({ mutate: mocks.update, reset: vi.fn() }), useChangeSubmissions: () => ({ mutate: mocks.change, reset: vi.fn() }), deleteErrorMessage: () => "",
  useClip: mocks.clip, useReleaseClip: () => ({ mutate: mocks.release }), releaseErrorMessage: () => "",
}));
vi.mock("@/lib/hooks/useCoaches", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/hooks/useCoaches")>(),
  useCoaches: mocks.coaches,
}));
vi.mock("@/app/upload/_components/MediaUploader", () => ({ MediaUploader: (props: unknown) => { mocks.upload(props); return <div data-testid="uploader" />; } }));
vi.mock("@/app/feed/_components/Comments", () => ({ Comments: () => <h2>Comments</h2> }));
vi.mock("@/app/submissions/_components/MediaPlayer", () => ({ MediaPlayer: ({ assetId, userId }: { assetId: string; userId: string }) => <div data-testid="player" data-asset={assetId} data-user={userId} /> }));

const submission: Submission = {
  id: "submission-id", member_id: "member", coach_id: "coach", member_name: "Cleo Member", coach_name: "Tia Coach", coach_is_verified: false, conversation_id: "conversation",
  title: "Squat technique", sport: null, is_public: null, is_review_public: false, status: "DRAFT", created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z", media_asset: null,
};
const create = vi.fn();

beforeEach(() => {
  mocks.user.mockReturnValue({ data: { id: "member", role: "MEMBER" } as User });
  mocks.list.mockReturnValue({ data: [submission], refetch: vi.fn() });
  mocks.detail.mockReturnValue({ data: submission, refetch: vi.fn() });
  mocks.create.mockReturnValue({ mutateAsync: create });
  create.mockResolvedValue(submission);
  mocks.clip.mockReturnValue({ data: {} });
  mocks.coaches.mockReturnValue({ data: [{ id: "coach", full_name: "Tia Coach", specialization: "Squats", bio: "Ten years of coaching.", is_verified: false }] });
});

describe("submission screens", () => {
  it("creates a draft then navigates to its upload detail", async () => {
    render(<SubmissionList />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "  Squat technique  " } });
    expect(screen.getByRole("option", { name: "Tia Coach - Squats" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Coach"), { target: { value: "coach" } });
    expect(screen.getByText("Ten years of coaching.")).toBeTruthy();
    fireEvent.submit(screen.getByRole("button", { name: "Create submission" }).closest("form")!);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/submissions/submission-id"));
    expect(create).toHaveBeenCalledWith({ title: "Squat technique", coach_id: "coach", sport: "BADMINTON" });
  });

  it("posts to the feed without a coach, and says who can watch", async () => {
    render(<SubmissionList />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Smash" } });
    fireEvent.click(screen.getByLabelText("The feed"));
    expect(screen.queryByLabelText("Coach")).toBeNull();
    expect(screen.getByText(/Everyone signed in to ViCo can watch/)).toBeTruthy();
    fireEvent.submit(screen.getByRole("button", { name: "Create submission" }).closest("form")!);
    await waitFor(() => expect(create).toHaveBeenCalledWith({ title: "Smash", coach_id: null, sport: "BADMINTON" }));
  });

  it("holds the review and the chat back until a coach picks the clip", () => {
    const unclaimed = { ...submission, coach_id: null, coach_name: null, is_public: true, status: "READY", media_asset: { id: "asset", status: "READY" } } as Submission;
    mocks.list.mockReturnValue({ data: [unclaimed], refetch: vi.fn() });
    const list = render(<SubmissionList />);
    expect(screen.getByText("To the feed")).toBeTruthy();
    list.unmount();
    mocks.detail.mockReturnValue({ data: unclaimed, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByTestId("player")).toBeTruthy();
    expect(screen.getByText(/This clip is public/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Comments" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
  });

  it("lets the member make a feed clip private, but not a clip sent to one coach", () => {
    const direct = render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.queryByRole("button", { name: /Make p/ })).toBeNull();
    direct.unmount();
    mocks.detail.mockReturnValue({ data: { ...submission, is_public: true, status: "REVIEWED" }, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    fireEvent.click(screen.getByRole("button", { name: "Make private" }));
    expect(mocks.update).toHaveBeenCalledWith({ is_public: false });
    fireEvent.click(screen.getByRole("button", { name: "Share the review" }));
    expect(mocks.update).toHaveBeenLastCalledWith({ is_review_public: true });
  });

  it("lets the member edit, hide and delete only after Edit submissions", () => {
    mocks.list.mockReturnValue({ data: [{ ...submission, is_public: true }, { ...submission, id: "direct", title: "Drop" }], refetch: vi.fn() });
    render(<SubmissionList />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Edit Squat|Delete|Make private)/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit submissions" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Delete" }).disabled).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Drop" }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Make private" }).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete (1)" }));
    // Another selection needs another confirmation.
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Squat technique" }));
    expect(screen.queryByRole("button", { name: /Yes, delete/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Make private (1)" }));
    expect(mocks.change.mock.lastCall?.[0]).toEqual({ ids: ["submission-id"], change: "hide" });
    fireEvent.click(screen.getByRole("button", { name: "Delete (2)" }));
    expect(mocks.change).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete them" }));
    expect(mocks.change.mock.lastCall?.[0]).toEqual({ ids: ["submission-id", "direct"], change: "delete" });

    fireEvent.click(screen.getByRole("button", { name: "Edit Squat technique" }));
    const form = screen.getByRole("form", { name: "Edit Squat technique" });
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: " Deep squat " } });
    fireEvent.submit(form);
    expect(mocks.update.mock.lastCall?.[0]).toEqual({ title: "Deep squat" });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("tells the coach of a feed clip who can read the review", () => {
    mocks.user.mockReturnValue({ data: { id: "coach", role: "COACH" } });
    for (const [other, text] of [[{ is_public: true }, /can make this review public at any time/], [{ is_public: true, is_review_public: true }, /shares this review: everyone signed in/]] as const) {
      mocks.detail.mockReturnValue({ data: { ...submission, ...other, status: "READY" }, refetch: vi.fn() });
      const view = render(<SubmissionDetail submissionId="submission-id" />);
      expect(screen.getByText(text)).toBeTruthy();
      view.unmount();
    }
    mocks.detail.mockReturnValue({ data: submission, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.queryByText(/this review/)).toBeNull();
  });

  it("lets a coach give a picked clip back after confirming, until it is reviewed", () => {
    mocks.user.mockReturnValue({ data: { id: "coach", role: "COACH" } });
    for (const other of [{ is_public: null, status: "READY" }, { is_public: true, status: "REVIEWED" }]) {
      mocks.detail.mockReturnValue({ data: { ...submission, ...other }, refetch: vi.fn() });
      const view = render(<SubmissionDetail submissionId="submission-id" />);
      expect(screen.queryByRole("button", { name: "Give back" })).toBeNull();
      view.unmount();
    }
    mocks.detail.mockReturnValue({ data: { ...submission, is_public: false, status: "READY" }, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    fireEvent.click(screen.getByRole("button", { name: "Give back" }));
    expect(mocks.release).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Yes, give it back" }));
    expect(mocks.release).toHaveBeenCalled();
  });

  it.each(["COACH", "ADMIN"])("hides member creation for %s", (role) => {
    mocks.user.mockReturnValue({ data: { id: "other", role } });
    render(<SubmissionList />);
    expect(screen.queryByRole("button", { name: "Create submission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit submissions" })).toBeNull();
    expect(screen.getByRole("link", { name: /Squat technique/ }).getAttribute("href")).toBe("/submissions/submission-id");
  });

  it("cannot submit when no coach is available", () => {
    mocks.coaches.mockReturnValue({ data: [] });
    render(<SubmissionList />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Squat" } });
    expect(screen.getByText("No coaches are available yet.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create submission" }).disabled).toBe(true);
  });

  it("shows names instead of IDs", () => {
    const list = render(<SubmissionList />);
    expect(screen.getByText("To Tia Coach")).toBeTruthy();
    list.unmount();
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByText("Tia Coach")).toBeTruthy();
    expect(screen.getByText("Cleo Member")).toBeTruthy();
  });

  it("shows the verified badge only for verified coaches", () => {
    mocks.coaches.mockReturnValue({ data: [
      { id: "coach", full_name: "Tia Coach", specialization: "Squats", bio: null, is_verified: true },
      { id: "other", full_name: "Ana", specialization: null, bio: null, is_verified: false },
    ] });
    const list = render(<SubmissionList />);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(expect.arrayContaining(["Tia Coach - Verified - Squats", "Ana"]));
    fireEvent.change(screen.getByLabelText("Coach"), { target: { value: "other" } });
    expect(screen.queryByText("Verified")).toBeNull();
    fireEvent.change(screen.getByLabelText("Coach"), { target: { value: "coach" } });
    expect(screen.getByText("Verified")).toBeTruthy();
    list.unmount();

    const detail = render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.queryByText("Verified")).toBeNull();
    detail.unmount();
    mocks.detail.mockReturnValue({ data: { ...submission, coach_is_verified: true }, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByText("Verified")).toBeTruthy();
  });

  it("paginates and resets the offset when filtering", () => {
    mocks.list.mockReturnValue({ data: Array.from({ length: 20 }, (_, index) => ({ ...submission, id: String(index) })), refetch: vi.fn() });
    render(<SubmissionList />);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(mocks.list).toHaveBeenLastCalledWith("member", "", 20);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "READY" } });
    expect(mocks.list).toHaveBeenLastCalledWith("member", "READY", 0);
  });

  it("links the owner's draft to the uploader", () => {
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(mocks.upload).toHaveBeenCalledWith({ submissionId: "submission-id", disabled: false });
  });

  it("keeps the uploader mounted but prevents another reservation after PENDING", () => {
    const view = render(<SubmissionDetail submissionId="submission-id" />);
    mocks.detail.mockReturnValue({ data: { ...submission, status: "PENDING" }, refetch: vi.fn() });
    view.rerender(<SubmissionDetail submissionId="submission-id" />);
    expect(mocks.upload).toHaveBeenLastCalledWith({ submissionId: "submission-id", disabled: true });
    expect(screen.getByText("Awaiting upload")).toBeTruthy();
  });

  it("does not show an uploader to the assigned coach", () => {
    mocks.user.mockReturnValue({ data: { id: "coach", role: "COACH" } });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.queryByTestId("uploader")).toBeNull();
  });

  it("hides stale detail and upload controls on access failure", () => {
    const refetch = vi.fn();
    mocks.detail.mockReturnValue({ data: submission, isError: true, error: { isAxiosError: true, response: { status: 404 } }, refetch });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByRole("alert").textContent).toContain("Submission not found");
    expect(screen.queryByText("Squat technique")).toBeNull();
    expect(screen.queryByTestId("uploader")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each(["MEMBER", "COACH", "ADMIN"])("shows a ready asset's player to an authorized %s", (role) => {
    mocks.user.mockReturnValue({ data: { id: "viewer", role } });
    mocks.detail.mockReturnValue({ data: { ...submission, status: "READY", media_asset: { id: "asset", status: "READY" } }, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByTestId("player").getAttribute("data-asset")).toBe("asset");
    expect(screen.getByTestId("player").getAttribute("data-user")).toBe("viewer");
  });

  it.each(["PENDING", "TRANSCODING", "FAILED"])("does not request playback for a %s asset", (status) => {
    mocks.detail.mockReturnValue({ data: { ...submission, status, media_asset: { id: "asset", status } }, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.queryByTestId("player")).toBeNull();
  });
});