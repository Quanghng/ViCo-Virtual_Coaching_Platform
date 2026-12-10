import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

import { ChatPanel } from "@/app/submissions/_components/ChatPanel";
import { apiClient } from "@/lib/api/client";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

const base = { conversation_id: "c", created_at: "2026-12-10T00:00:00Z" };

it("renders each message type and posts a trimmed text message", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: [
    { ...base, id: "1", sender_id: "other", type: "TEXT", content: "Nice set", media_asset_id: null, review_id: null },
    { ...base, id: "2", sender_id: "client", type: "MEDIA_SUBMISSION", content: null, media_asset_id: "a", review_id: null },
    { ...base, id: "3", sender_id: "trainer", type: "REVIEW", content: null, media_asset_id: null, review_id: "r" },
    { ...base, id: "4", sender_id: null, type: "SYSTEM", content: "Video processing failed.", media_asset_id: null, review_id: null },
  ] });
  vi.mocked(apiClient.post).mockResolvedValue({ data: {} });
  render(<QueryClientProvider client={new QueryClient()}><ChatPanel conversationId="c" userId="client" /></QueryClientProvider>);

  expect(await screen.findByText("Nice set")).toBeTruthy();
  expect(screen.getByText(/ready for review/)).toBeTruthy();
  expect(screen.getByText(/submitted a review/)).toBeTruthy();
  expect(screen.getByText(/processing failed/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "  hello  " } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/api/v1/conversations/c/messages", { content: "hello" }));
});
