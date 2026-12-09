"use client";

import { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import Hls, { type FragmentLoaderContext, type HlsConfig, type Loader, type LoaderCallbacks, type LoaderConfiguration } from "hls.js";

import { apiClient } from "@/lib/api/client";
import type { PlaybackTicket } from "@/lib/api/types";

function playbackError(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Your session has expired. Sign in again.";
      case 403:
      case 404: return "Playback access is unavailable.";
      case 409: return "This clip is not ready for playback.";
    }
  }
  return "Could not load this clip. Please try again.";
}

export function useMediaPlayback(assetId: string, userId: string) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ loading: boolean; error: string | null }>({ loading: true, error: null });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    let stopped = false;
    let player: Hls | undefined;
    let ticket: PlaybackTicket | undefined;
    let renewAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: Promise<PlaybackTicket> | undefined;

    function dispose() {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
      player?.destroy();
      player = undefined;
      video!.pause();
      video!.removeAttribute("src");
      video!.removeAttribute("poster");
      video!.load();
      ticket = undefined;
    }

    function fail(message: string) {
      if (stopped) return;
      dispose();
      setState({ loading: false, error: message });
    }

    function getTicket(): Promise<PlaybackTicket> {
      if (stopped) return Promise.reject(new Error("Playback stopped"));
      if (pending) return pending;
      if (ticket && Date.now() < renewAt) return Promise.resolve(ticket);
      const requestedAt = Date.now();
      pending = apiClient.get<PlaybackTicket>(`/api/v1/media/${encodeURIComponent(assetId)}/play`, {
        signal: controller.signal,
      }).then(({ data }) => {
        if (stopped) throw new Error("Playback stopped");
        const lifetime = data.expires_in * 1000;
        renewAt = requestedAt + lifetime - Math.min(30_000, lifetime / 2);
        if (data.asset_id !== assetId || !Number.isFinite(lifetime) || lifetime <= 0 || renewAt <= Date.now()) {
          throw new Error("Invalid playback contract");
        }
        ticket = data;
        if (data.thumbnail_url) video!.poster = data.thumbnail_url;
        else video!.removeAttribute("poster");
        clearTimeout(timer);
        timer = setTimeout(() => { void getTicket().catch(() => {}); }, renewAt - Date.now());
        return data;
      }).catch((error: unknown) => {
        fail(playbackError(error));
        throw error;
      }).finally(() => { pending = undefined; });
      return pending;
    }

    const FragmentLoader = Hls.DefaultConfig.loader as new (config: HlsConfig) => Loader<FragmentLoaderContext>;
    class SegmentLoader extends FragmentLoader {
      private cancelled = false;

      override load(context: FragmentLoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<FragmentLoaderContext>) {
        this.cancelled = false;
        void getTicket().then((current) => {
          if (this.cancelled || stopped) return;
          const segment = new URL(context.url).pathname.split("/").pop() ?? "";
          if (!/^seg_[0-9]{3,10}\.ts$/.test(segment) || !current.segment_url_template.includes("{segment}")) {
            fail("This clip has an unsupported segment format.");
            return;
          }
          context.url = current.segment_url_template.replace("{segment}", segment);
          super.load(context, config, callbacks);
        }).catch(() => {});
      }

      override abort() {
        this.cancelled = true;
        super.abort();
      }

      override destroy() {
        this.cancelled = true;
        super.destroy();
      }
    }

    function resume() {
      if (!stopped && document.visibilityState === "visible") void getTicket().catch(() => {});
    }

    async function start() {
      setState({ loading: true, error: null });
      if (!Hls.isSupported()) {
        fail("Playback is not supported in this browser. Try a browser with Media Source support.");
        return;
      }
      try {
        const initial = await getTicket();
        if (stopped) return;
        player = new Hls({ fLoader: SegmentLoader });
        player.on(Hls.Events.MANIFEST_PARSED, () => setState({ loading: false, error: null }));
        player.on(Hls.Events.ERROR, (_event, data) => {
          if (data.fatal) fail("Playback failed. Please try again.");
        });
        player.attachMedia(video!);
        player.loadSource(initial.playlist_url);
      } catch {
        fail("Could not load this clip. Please try again.");
      }
    }

    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    void start();
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      dispose();
    };
  }, [assetId, userId, attempt]);

  return { videoRef, ...state, retry: () => setAttempt((value) => value + 1) };
}