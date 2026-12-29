import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SubmissionList } from "@/app/submissions/_components/SubmissionList";
import { SubmissionDetail } from "@/app/submissions/_components/SubmissionDetail";
import type { Submission, User } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  user: vi.fn(), list: vi.fn(), detail: vi.fn(), create: vi.fn(), push: vi.fn(), upload: vi.fn(), trainers: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: mocks.user }));
vi.mock("@/lib/hooks/useRealtimeEvents", () => ({ useRealtimeEvents: vi.fn() }));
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
vi.mock("@/lib/hooks/useTrainers", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/hooks/useTrainers")>(),
  useTrainers: mocks.trainers,
}));
vi.mock("@/app/upload/_components/MediaUploader", () => ({ MediaUploader: (props: unknown) => { mocks.upload(props); return <div data-testid="uploader" />; } }));
vi.mock("@/app/submissions/_components/MediaPlayer", () => ({ MediaPlayer: ({ assetId, userId }: { assetId: string; userId: string }) => <div data-testid="player" data-asset={assetId} data-user={userId} /> }));

const submission: Submission = {
  id: "submission-id", client_id: "client", trainer_id: "trainer", client_name: "Cleo Client", trainer_name: "Tia Trainer", conversation_id: "conversation",
  title: "Squat technique", status: "DRAFT", created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z", media_asset: null,
};
const create = vi.fn();

beforeEach(() => {
  mocks.user.mockReturnValue({ data: { id: "client", role: "CLIENT" } as User });
  mocks.list.mockReturnValue({ data: [submission], refetch: vi.fn() });
  mocks.detail.mockReturnValue({ data: submission, refetch: vi.fn() });
  mocks.create.mockReturnValue({ mutateAsync: create });
  create.mockResolvedValue(submission);
  mocks.trainers.mockReturnValue({ data: [{ id: "trainer", full_name: "Tia Trainer", specialization: "Squats", bio: "Ten years of coaching." }] });
});

describe("submission screens", () => {
  it("creates a draft then navigates to its upload detail", async () => {
    render(<SubmissionList />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "  Squat technique  " } });
    expect(screen.getByRole("option", { name: "Tia Trainer - Squats" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Trainer"), { target: { value: "trainer" } });
    expect(screen.getByText("Ten years of coaching.")).toBeTruthy();
    fireEvent.submit(screen.getByRole("button", { name: "Create submission" }).closest("form")!);
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/submissions/submission-id"));
    expect(create).toHaveBeenCalledWith({ title: "Squat technique", trainer_id: "trainer" });
  });

  it.each(["TRAINER", "ADMIN"])("hides client creation for %s", (role) => {
    mocks.user.mockReturnValue({ data: { id: "other", role } });
    render(<SubmissionList />);
    expect(screen.queryByRole("button", { name: "Create submission" })).toBeNull();
    expect(screen.getByRole("link", { name: /Squat technique/ }).getAttribute("href")).toBe("/submissions/submission-id");
  });

  it("cannot submit when no trainer is available", () => {
    mocks.trainers.mockReturnValue({ data: [] });
    render(<SubmissionList />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Squat" } });
    expect(screen.getByText("No trainers are available yet.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create submission" }).disabled).toBe(true);
  });

  it("shows names instead of IDs", () => {
    const list = render(<SubmissionList />);
    expect(screen.getByText("Trainer: Tia Trainer")).toBeTruthy();
    list.unmount();
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByText("Tia Trainer")).toBeTruthy();
    expect(screen.getByText("Cleo Client")).toBeTruthy();
  });

  it("paginates and resets the offset when filtering", () => {
    mocks.list.mockReturnValue({ data: Array.from({ length: 20 }, (_, index) => ({ ...submission, id: String(index) })), refetch: vi.fn() });
    render(<SubmissionList />);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(mocks.list).toHaveBeenLastCalledWith("client", "", 20);
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "READY" } });
    expect(mocks.list).toHaveBeenLastCalledWith("client", "READY", 0);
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

  it("does not show an uploader to the assigned trainer", () => {
    mocks.user.mockReturnValue({ data: { id: "trainer", role: "TRAINER" } });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.queryByTestId("uploader")).toBeNull();
  });

  it("hides stale detail and upload controls on access failure", () => {
    mocks.detail.mockReturnValue({ data: submission, isError: true, error: { isAxiosError: true, response: { status: 404 } }, refetch: vi.fn() });
    render(<SubmissionDetail submissionId="submission-id" />);
    expect(screen.getByRole("alert").textContent).toContain("Submission not found");
    expect(screen.queryByText("Squat technique")).toBeNull();
    expect(screen.queryByTestId("uploader")).toBeNull();
  });

  it.each(["CLIENT", "TRAINER", "ADMIN"])("shows a ready asset's player to an authorized %s", (role) => {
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