import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Notifications } from "@/components/Notifications";
import { apiClient } from "@/lib/api/client";
import type { Notification } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({ pathname: "/feed" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));
vi.mock("@/lib/hooks/useRealtimeEvents", () => ({ useRealtimeEvents: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

const entry = (id: string, over: Partial<Notification> = {}): Notification => ({
  id, type: "REVIEW_SUBMITTED", actor_id: "tia", actor_name: "Tia", submission_id: `s-${id}`, submission_title: "Smash", is_read: false, created_at: `2026-12-30T10:00:0${id}`, ...over,
});
const serve = (...items: Notification[]) => vi.mocked(apiClient.get).mockResolvedValue({ data: items });

let client: QueryClient;
const show = () => render(<QueryClientProvider client={client}><Notifications userId="me" /></QueryClientProvider>);
const refresh = () => act(async () => { await client.invalidateQueries(); });
const toast = () => document.querySelector<HTMLElement>("[aria-live]")!;

beforeEach(() => {
  client = new QueryClient();
  mocks.pathname = "/feed";
  HTMLElement.prototype.hidePopover = vi.fn();
  vi.mocked(apiClient.post).mockReset().mockResolvedValue({});
});
afterEach(() => { client.clear(); vi.useRealTimers(); });

it("counts unread notifications and marks them all as read", async () => {
  serve(entry("2"), entry("1", { type: "MESSAGE" }), entry("0", { is_read: true }));
  show();
  expect(await screen.findByRole("button", { name: "Notifications, 2 unread" })).toBeTruthy();
  expect(screen.getByText("Feedback from Tia is ready", { selector: ".font-semibold" })).toBeTruthy();
  fireEvent.click(screen.getByText("Mark all as read"));
  await waitFor(() => expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy());
  expect(apiClient.post).toHaveBeenCalledWith("/api/v1/notifications/read", { ids: ["2", "1"] });
});

it("shows only new arrivals as a toast, which goes away by itself", async () => {
  serve(entry("1"));
  show();
  await screen.findByRole("button", { name: "Notifications, 1 unread" });
  expect(toast().textContent).toBe("");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  serve(entry("2", { type: "MESSAGE" }), entry("1"));
  await refresh();
  act(() => { vi.advanceTimersByTime(1); }); // React Query tells its observers in a timeout.
  expect(within(toast()).getByText("Tia sent you a message")).toBeTruthy();
  expect(toast().textContent).toContain("Submission: Smash");
  fireEvent.mouseEnter(toast().firstElementChild!);
  act(() => { vi.advanceTimersByTime(10_000); });
  expect(toast().textContent).not.toBe("");
  fireEvent.mouseLeave(toast().firstElementChild!);
  act(() => { vi.advanceTimersByTime(6_000); });
  expect(toast().textContent).toBe("");
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("reads what belongs to the open submission without a toast", async () => {
  mocks.pathname = "/submissions/s-2";
  serve(entry("1"));
  show();
  await screen.findByRole("button", { name: "Notifications, 1 unread" });
  serve(entry("2"), entry("1"));
  await refresh();
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith("/api/v1/notifications/read", { ids: ["2"] }));
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  expect(toast().textContent).toBe("");
});

it("leads to the clip's comments and to a new follower", async () => {
  mocks.pathname = "/submissions/s-1";
  serve(entry("2", { type: "NEW_FOLLOWER", submission_id: null, submission_title: null }), entry("1", { type: "CLIP_COMMENTED" }));
  show();
  await screen.findByRole("button", { name: "Notifications, 2 unread" });
  const href = (text: string) => screen.getByText(text).closest("a")!.getAttribute("href");
  expect(href("Tia follows you now")).toBe("/people/tia");
  expect(href("Tia commented on your clip")).toBe("/feed/s-1");
  // The submission page does not show comments, so being there is not reading them.
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("does not retry in a loop when marking as read fails", async () => {
  mocks.pathname = "/submissions/s-1";
  vi.mocked(apiClient.post).mockRejectedValue(new Error("offline"));
  serve(entry("1"));
  show();
  await waitFor(() => expect(apiClient.post).toHaveBeenCalled());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(apiClient.post).toHaveBeenCalledTimes(1);
});
