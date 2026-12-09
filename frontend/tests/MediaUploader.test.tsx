import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { MediaUploader } from "@/app/upload/_components/MediaUploader";

const mocks = vi.hoisted(() => ({ uploadHook: vi.fn(), realtime: vi.fn(), upload: vi.fn(), reset: vi.fn() }));
vi.mock("@/lib/hooks/useMediaUpload", () => ({ useMediaUpload: mocks.uploadHook }));
vi.mock("@/lib/hooks/useMediaStatus", () => ({ useMediaStatus: () => null }));
vi.mock("@/lib/hooks/useRealtimeEvents", () => ({ useRealtimeEvents: mocks.realtime }));

const idle = { upload: mocks.upload, reset: mocks.reset, cancel: vi.fn(), phase: "idle", progress: 0, assetId: null, error: null, isUploading: false };
beforeEach(() => { mocks.uploadHook.mockReturnValue(idle); mocks.realtime.mockReturnValue({ connected: true }); });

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