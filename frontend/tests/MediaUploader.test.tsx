import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { MediaUploader } from "@/app/upload/_components/MediaUploader";

const mocks = vi.hoisted(() => ({ uploadHook: vi.fn(), realtime: vi.fn(), upload: vi.fn(), reset: vi.fn(), status: vi.fn() }));
vi.mock("@/lib/hooks/useMediaUpload", () => ({ useMediaUpload: mocks.uploadHook }));
vi.mock("@/lib/hooks/useMediaStatus", () => ({ useMediaStatus: mocks.status }));
vi.mock("@/lib/hooks/useRealtimeEvents", () => ({ useRealtimeEvents: mocks.realtime }));

const idle = { upload: mocks.upload, reset: mocks.reset, cancel: vi.fn(), phase: "idle", progress: 0, assetId: null, error: null, isUploading: false };
beforeEach(() => { mocks.uploadHook.mockReturnValue(idle); mocks.realtime.mockReturnValue({ connected: true }); mocks.status.mockReturnValue(null); });

it("does not open a second stream for a linked upload", () => {
  render(<MediaUploader submissionId="id" />);
  expect(mocks.uploadHook).toHaveBeenCalledWith("id");
  expect(mocks.realtime).toHaveBeenCalledWith(false);
});

it("keeps progress visible when the persisted reservation disables new uploads", () => {
  const view = render(<MediaUploader submissionId="id" />);
  fireEvent.change(screen.getByLabelText("Movement clip"), { target: { files: [new File(["clip"], "clip.mp4", { type: "video/mp4" })] } });
  mocks.uploadHook.mockReturnValue({ ...idle, isUploading: true, phase: "uploading", progress: 40, assetId: "asset" });
  view.rerender(<MediaUploader submissionId="id" disabled />);
  expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");
  expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Uploading…" }) as HTMLButtonElement).disabled).toBe(true);
});

it("prevents a second ticket after a reserved storage upload fails", () => {
  mocks.uploadHook.mockReturnValue({ ...idle, phase: "error", assetId: "asset", error: new Error("Offline") });
  render(<MediaUploader submissionId="id" />);
  expect((screen.getByRole("button", { name: "Upload" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Upload another" })).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("reserved");
});

it.each([
  [undefined, "60", "Too many attempts. Try again in 1 minute."],
  ["id", "61", "Too many attempts. Try again in 2 minutes."],
  ["id", undefined, "Too many attempts. Please try again later."],
])("explains a rate-limited upload (submission %s, Retry-After %s)", (submissionId, retryAfter, message) => {
  const error = Object.assign(new Error("Request failed with status code 429"), { isAxiosError: true, response: { status: 429, headers: { "retry-after": retryAfter } } });
  mocks.uploadHook.mockReturnValue({ ...idle, phase: "error", error });
  render(<MediaUploader submissionId={submissionId} />);
  expect(screen.getByText(message)).toBeTruthy();
});

it("refuses a dropped file that is not a video", () => {
  render(<MediaUploader submissionId="id" />);
  fireEvent.change(screen.getByLabelText("Movement clip"), { target: { files: [new File(["x"], "notes.pdf", { type: "application/pdf" })] } });
  expect(screen.getByRole("alert").textContent).toContain("not a video");
  expect((screen.getByRole("button", { name: "Upload" }) as HTMLButtonElement).disabled).toBe(true);
});

it("explains why a linked clip failed", () => {
  mocks.uploadHook.mockReturnValue({ ...idle, phase: "uploaded", assetId: "asset" });
  mocks.status.mockReturnValue({ asset_id: "asset", status: "FAILED", duration_seconds: null, failure_reason: "DURATION_EXCEEDED" });
  render(<MediaUploader submissionId="id" disabled />);
  expect(screen.getByRole("alert").textContent).toContain("60-second limit");
});
