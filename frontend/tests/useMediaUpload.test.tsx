import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import axios from "axios";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { useMediaUpload } from "@/lib/hooks/useMediaUpload";

vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn() } }));
vi.mock("axios", () => ({ default: { put: vi.fn() } }));

const ticket = {
  asset_id: "asset-id",
  storage_key: "media/owner/asset/source.mp4",
  upload_url: "https://storage.example/signed-put",
  required_headers: { "Content-Type": "video/mp4" },
};

function setup(submissionId?: string) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useMediaUpload(submissionId), { wrapper }), invalidate };
}

describe("submission upload linkage", () => {
  it.each([undefined, "submission-id"])("uploads directly with linkage %s", async (submissionId) => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: ticket });
    vi.mocked(axios.put).mockResolvedValue({});
    const { result, invalidate } = setup(submissionId);
    const file = new File(["clip"], "clip.mp4", { type: "video/mp4" });

    await act(async () => { await result.current.upload(file); });

    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/media/request-upload", {
      filename: "clip.mp4", mime_type: "video/mp4", size_bytes: 4,
      ...(submissionId ? { submission_id: submissionId } : {}),
    });
    expect(axios.put).toHaveBeenCalledWith(ticket.upload_url, file, expect.objectContaining({
      headers: ticket.required_headers, signal: expect.any(AbortSignal),
      onUploadProgress: expect.any(Function),
    }));
    expect(result.current.phase).toBe("uploaded");
    expect(invalidate).toHaveBeenCalledTimes(submissionId ? 1 : 0);
  });

  it("refreshes the reserved submission after a storage failure", async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: ticket });
    vi.mocked(axios.put).mockRejectedValue(new Error("Storage unavailable"));
    const { result, invalidate } = setup("submission-id");

    await act(async () => {
      await expect(result.current.upload(new File(["clip"], "clip.mp4"))).rejects.toThrow("Storage unavailable");
    });

    expect(result.current.phase).toBe("error");
    expect(result.current.assetId).toBe(ticket.asset_id);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["submissions"] });
  });
});