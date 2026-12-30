import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { useRealtimeEvents } from "@/lib/hooks/useRealtimeEvents";

vi.mock("@/lib/api/client", () => ({ apiBaseUrl: "https://api.example", apiClient: { post: vi.fn() } }));

class Stream extends EventTarget {
  static instances: Stream[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(public url: string) { super(); Stream.instances.push(this); }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); Stream.instances = []; });

it("refreshes submissions on stream open, media events and reconnection", async () => {
  vi.stubGlobal("EventSource", Stream);
  vi.mocked(apiClient.post).mockResolvedValue({ data: { ticket: "single-use" } });
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result, unmount } = renderHook(() => useRealtimeEvents(), { wrapper });
  await waitFor(() => expect(Stream.instances).toHaveLength(1));
  const stream = Stream.instances[0];
  act(() => stream.onopen?.());
  expect(result.current.connected).toBe(true);
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["submissions"] });
  invalidate.mockClear();
  act(() => stream.dispatchEvent(new MessageEvent("media_updated", { data: JSON.stringify({ data: { asset_id: "asset", status: "READY" } }) })));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["submissions"] });
  invalidate.mockClear();
  act(() => stream.dispatchEvent(new MessageEvent("message_created")));
  for (const key of ["messages", "reviews", "submissions", "notifications"]) {
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
  }
  invalidate.mockClear();
  vi.useFakeTimers();
  act(() => stream.onerror?.());
  expect(stream.close).toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(Stream.instances).toHaveLength(2);
  act(() => Stream.instances[1].onopen?.());
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["submissions"] });
  expect(apiClient.post).toHaveBeenCalledTimes(2);
  unmount();
  expect(Stream.instances[1].close).toHaveBeenCalled();
  client.clear();
});