import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FragmentLoaderContext, HlsConfig, LoaderCallbacks, LoaderConfiguration } from "hls.js";

import { MediaPlayer } from "@/app/submissions/_components/MediaPlayer";
import type { PlaybackTicket } from "@/lib/api/types";

const mocks = vi.hoisted(() => ({
  get: vi.fn(), supported: vi.fn(), destroy: vi.fn(), source: vi.fn(), load: vi.fn(),
  configs: [] as HlsConfig[],
  handlers: new Map<string, (event: string, data: { fatal: boolean }) => void>(),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: mocks.get } }));
vi.mock("hls.js", () => ({
  default: class {
    static isSupported = mocks.supported;
    static Events = { MANIFEST_PARSED: "manifest", ERROR: "error" };
    static DefaultConfig = { loader: class {
      load(...args: unknown[]) { mocks.load(...args); }
      abort() {}
      destroy() {}
    } };
    constructor(config: HlsConfig) { mocks.configs.push(config); }
    on(event: string, handler: (event: string, data: { fatal: boolean }) => void) { mocks.handlers.set(event, handler); }
    attachMedia() {}
    loadSource = mocks.source;
    destroy = mocks.destroy;
  },
}));

const ticket: PlaybackTicket = {
  asset_id: "asset", playlist_url: "https://storage.test/hls/index.m3u8?signature=private",
  thumbnail_url: "https://storage.test/thumb.jpg?signature=private",
  segment_url_template: "https://api.test/api/v1/media/asset/play/segments/{segment}?ticket=first",
  expires_in: 300,
};
const config = {} as LoaderConfiguration;
const callbacks = {} as LoaderCallbacks<FragmentLoaderContext>;
function context(filename = "seg_001.ts") {
  return { url: `https://storage.test/hls/${filename}`, responseType: "arraybuffer" } as FragmentLoaderContext;
}
async function flush() { await act(async () => {}); }
function loader() {
  const current = mocks.configs.at(-1)!;
  return new current.fLoader!(current);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  mocks.configs.length = 0;
  mocks.handlers.clear();
  mocks.supported.mockReturnValue(true);
  mocks.get.mockResolvedValue({ data: ticket });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("private HLS playback", () => {
  it("loads the signed playlist and sends segments only through the ticket template", async () => {
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    expect(mocks.get).toHaveBeenCalledWith("/api/v1/media/asset/play", { signal: expect.any(AbortSignal) });
    expect(mocks.source).toHaveBeenCalledWith(ticket.playlist_url);
    const video = screen.getByLabelText("Submission clip") as HTMLVideoElement;
    expect(video.poster).toBe(ticket.thumbnail_url);
    loader().load(context(), config, callbacks);
    await flush();
    expect(mocks.load.mock.calls[0][0].url).toBe("https://api.test/api/v1/media/asset/play/segments/seg_001.ts?ticket=first");
    expect(mocks.load.mock.calls[0][0].headers).toBeUndefined();
    act(() => mocks.handlers.get("manifest")!("manifest", { fatal: false }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renews before expiry without recreating the player or resetting its position", async () => {
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    const video = screen.getByLabelText("Submission clip") as HTMLVideoElement;
    video.currentTime = 17;
    mocks.get.mockResolvedValue({ data: { ...ticket, segment_url_template: ticket.segment_url_template.replace("first", "renewed") } });
    await act(async () => { await vi.advanceTimersByTimeAsync(270_000); });
    loader().load(context("seg_002.ts"), config, callbacks);
    await flush();
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.configs).toHaveLength(1);
    expect(mocks.source).toHaveBeenCalledTimes(1);
    expect(video.currentTime).toBe(17);
    expect(mocks.load.mock.calls[0][0].url).toContain("seg_002.ts?ticket=renewed");
  });

  it("deduplicates renewal after sleep and cancels an aborted fragment before dispatch", async () => {
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    vi.setSystemTime(Date.now() + 310_000);
    let resolve!: (value: { data: PlaybackTicket }) => void;
    mocks.get.mockReturnValue(new Promise((done) => { resolve = done; }));
    const cancelled = loader();
    cancelled.load(context(), config, callbacks);
    cancelled.abort();
    loader().load(context("seg_002.ts"), config, callbacks);
    expect(mocks.get).toHaveBeenCalledTimes(2);
    expect(mocks.load).not.toHaveBeenCalled();
    resolve({ data: { ...ticket, segment_url_template: ticket.segment_url_template.replace("first", "awake") } });
    await flush();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(mocks.load.mock.calls[0][0].url).toContain("seg_002.ts?ticket=awake");
  });

  it.each([401, 403, 404, 409])("handles HTTP %s without exposing signed URLs or retrying automatically", async (status) => {
    mocks.get.mockRejectedValue({ isAxiosError: true, response: { status }, message: ticket.playlist_url });
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    expect(screen.getByRole("alert").textContent).not.toContain("signature");
    expect(mocks.source).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(mocks.get).toHaveBeenCalledTimes(1);
    mocks.get.mockResolvedValue({ data: ticket });
    fireEvent.click(screen.getByRole("button", { name: "Retry playback" }));
    await flush();
    expect(mocks.source).toHaveBeenCalledTimes(1);
  });

  it("stops playback and removes credentials if renewal loses authorization", async () => {
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    mocks.get.mockRejectedValue({ isAxiosError: true, response: { status: 404 } });
    await act(async () => { await vi.advanceTimersByTimeAsync(270_000); });
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert").textContent).toBe("Playback access is unavailable.");
    expect(screen.getByLabelText("Submission clip").hasAttribute("poster")).toBe(false);
  });

  it("changes the playback speed and follows the browser's own speed menu", async () => {
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    const video = screen.getByLabelText("Submission clip") as HTMLVideoElement;
    const speed = screen.getByLabelText("Speed") as HTMLSelectElement;
    expect(speed.value).toBe("1");
    fireEvent.change(speed, { target: { value: "0.5" } });
    expect([video.playbackRate, video.defaultPlaybackRate, speed.value]).toEqual([0.5, 0.5, "0.5"]);
    video.playbackRate = 1.5;
    fireEvent(video, new Event("ratechange"));
    expect(speed.value).toBe("1.5");
  });

  it("cleans up requests, media and renewal timers on unmount", async () => {
    const view = render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    const signal = mocks.get.mock.calls[0][1].signal as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it("discards a late response after the user changes", async () => {
    let resolve!: (value: { data: PlaybackTicket }) => void;
    mocks.get.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const view = render(<MediaPlayer assetId="asset" userId="member" />);
    view.rerender(<MediaPlayer assetId="asset" userId="coach" />);
    await flush();
    resolve({ data: ticket });
    await flush();
    expect(mocks.source).toHaveBeenCalledTimes(1);
    expect(mocks.get.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it("rejects unmanaged segment names and handles fatal player errors", async () => {
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    loader().load(context("source.mp4"), config, callbacks);
    await flush();
    expect(mocks.load).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("unsupported segment");
    fireEvent.click(screen.getByRole("button", { name: "Retry playback" }));
    await flush();
    act(() => mocks.handlers.get("error")!("error", { fatal: true }));
    expect(screen.getByRole("alert").textContent).toBe("Playback failed. Please try again.");
  });

  it("shows an explicit unsupported state without trying unsafe native HLS", async () => {
    mocks.supported.mockReturnValue(false);
    render(<MediaPlayer assetId="asset" userId="member" />);
    await flush();
    expect(screen.getByRole("alert").textContent).toContain("not supported");
    expect(mocks.get).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Submission clip").hasAttribute("src")).toBe(false);
  });
});