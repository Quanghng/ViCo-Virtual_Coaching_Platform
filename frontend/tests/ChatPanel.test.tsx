import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import { ChatPanel } from "@/app/submissions/_components/ChatPanel";
import { apiClient } from "@/lib/api/client";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

beforeEach(() => localStorage.clear());

const openChat = () => fireEvent.click(screen.getByRole("button", { name: /^Chat/ }));

const base = { conversation_id: "c", created_at: "2026-12-10T00:00:00Z" };

it("renders each message type and posts a trimmed text message", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: [
    { ...base, id: "1", sender_id: "other", type: "TEXT", content: "Nice set", media_asset_id: null, review_id: null },
    { ...base, id: "2", sender_id: "member", type: "MEDIA_SUBMISSION", content: null, media_asset_id: "a", review_id: null },
    { ...base, id: "3", sender_id: "coach", type: "REVIEW", content: null, media_asset_id: null, review_id: "r" },
    { ...base, id: "4", sender_id: null, type: "SYSTEM", content: "Video processing failed.", media_asset_id: null, review_id: null },
  ] });
  vi.mocked(apiClient.post).mockResolvedValue({ data: {} });
  render(<QueryClientProvider client={new QueryClient()}><ChatPanel conversationId="c" userId="member" coachName="Tia" /></QueryClientProvider>);

  expect(await screen.findByText("Nice set")).toBeTruthy();
  expect(screen.getByText(/ready for review/)).toBeTruthy();
  expect(screen.getByText(/^Feedback from Tia\.$/)).toBeTruthy();
  expect(screen.getByText(/processing failed/)).toBeTruthy();

  openChat();
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "  hello  " } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/api/v1/conversations/c/messages", { content: "hello" }));
});

it("scrolls to the newest message, and only when there is a new one", async () => {
  const text = (id: string) => ({ ...base, id, sender_id: "other", type: "TEXT", content: `Message ${id}`, media_asset_id: null, review_id: null });
  vi.mocked(apiClient.get).mockResolvedValue({ data: [text("1")] });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><ChatPanel conversationId="c" userId="member" coachName="Tia" /></QueryClientProvider>);
  await screen.findByText("Message 1");
  openChat();
  const list = screen.getByRole("list");
  Object.defineProperty(list, "scrollHeight", { value: 500 }); // jsdom has no layout

  await act(() => client.invalidateQueries({ queryKey: ["messages"] }));
  expect(list.scrollTop).toBe(0);

  vi.mocked(apiClient.get).mockResolvedValue({ data: [text("1"), text("2")] });
  await act(() => client.invalidateQueries({ queryKey: ["messages"] }));
  await screen.findByText("Message 2");
  expect(list.scrollTop).toBe(500);
});

it("opens from the side bar, keeps the draft, and marks new messages until they are seen", async () => {
  const message = (id: string, sender_id: string) => ({ ...base, id, sender_id, type: "TEXT", content: `Message ${id}`, media_asset_id: null, review_id: null });
  vi.mocked(apiClient.get).mockResolvedValue({ data: [message("1", "other")] });
  const client = new QueryClient();
  const chat = <QueryClientProvider client={client}><ChatPanel conversationId="c" userId="member" coachName="Tia" /></QueryClientProvider>;
  const view = render(chat);

  const toggle = await screen.findByRole("button", { name: "Chat, new messages" });
  expect(screen.queryByRole("region", { name: "Chat" })).toBeNull();
  fireEvent.click(toggle);
  expect(screen.getByRole("region", { name: "Chat" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Half a tho" } });
  fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Escape" });
  expect(screen.queryByRole("region", { name: "Chat" })).toBeNull();
  expect(document.activeElement).toBe(toggle);
  expect(screen.getByLabelText<HTMLInputElement>("Message").value).toBe("Half a tho");

  // Seen stays seen after a reload, and your own message is not news.
  view.unmount();
  vi.mocked(apiClient.get).mockResolvedValue({ data: [message("1", "other"), message("2", "member")] });
  render(chat);
  await act(() => client.invalidateQueries({ queryKey: ["messages"] }));
  await screen.findByText("Message 2");
  expect(screen.getByRole("button", { name: "Chat" })).toBeTruthy();

  vi.mocked(apiClient.get).mockResolvedValue({ data: [message("1", "other"), message("2", "member"), message("3", "other")] });
  await act(() => client.invalidateQueries({ queryKey: ["messages"] }));
  expect(await screen.findByRole("button", { name: "Chat, new messages" })).toBeTruthy();
});
