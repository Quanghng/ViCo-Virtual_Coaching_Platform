"use client";

import { useEffect, useState } from "react";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiBaseUrl, apiClient } from "@/lib/api/client";
import type {
  ClientEvent,
  MediaAssetStatus,
  MediaUpdatedData,
  RealtimeTicket,
} from "@/lib/api/types";

const MAX_BACKOFF_MS = 30_000;

/** Status is monotonic: a late event must never walk the UI backwards. */
const STATUS_RANK: Record<MediaAssetStatus, number> = {
  PENDING: 0,
  UPLOADED: 1,
  TRANSCODING: 2,
  READY: 3,
  FAILED: 3,
};

export function mediaStatusKey(assetId: string): readonly unknown[] {
  return ["media", assetId];
}

export function applyMediaUpdate(
  queryClient: QueryClient,
  next: MediaUpdatedData,
): void {
  queryClient.setQueryData<MediaUpdatedData>(
    mediaStatusKey(next.asset_id),
    (prev) =>
      prev && STATUS_RANK[prev.status] > STATUS_RANK[next.status] ? prev : next,
  );
}

/**
 * One EventSource per mounted hook: `Notifications` holds the tab's. A ticket is minted first because EventSource cannot
 * send an Authorization header and the JWT must stay out of the URL.
 */
export function useRealtimeEvents(enabled = true): { connected: boolean } {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let source: EventSource | null = null;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function scheduleReconnect() {
      if (cancelled) return;
      const delay = Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
      attempt += 1;
      timer = setTimeout(connect, delay);
    }

    async function connect() {
      if (cancelled) return;
      try {
        const { data } = await apiClient.post<RealtimeTicket>(
          "/api/v1/realtime/ticket",
        );
        if (cancelled) return;
        const url = `${apiBaseUrl}/api/v1/realtime/stream?ticket=${encodeURIComponent(
          data.ticket,
        )}`;
        source = new EventSource(url);

        source.onopen = () => {
          attempt = 0;
          setConnected(true);
          void queryClient.invalidateQueries({ queryKey: ["submissions"] });
          void queryClient.invalidateQueries({ queryKey: ["messages"] });
          void queryClient.invalidateQueries({ queryKey: ["reviews"] });
          void queryClient.invalidateQueries({ queryKey: ["notifications"] });
        };

        source.addEventListener("media_updated", (event) => {
          try {
            const parsed = JSON.parse(
              (event as MessageEvent<string>).data,
            ) as ClientEvent;
            applyMediaUpdate(queryClient, parsed.data as MediaUpdatedData);
            void queryClient.invalidateQueries({ queryKey: ["submissions"] });
          } catch {
            // Ignore unparsable frames rather than tearing down the stream.
          }
        });

        // Ids only: refetch, so content never rides the stream.
        // Every event about a submission also writes a chat message.
        source.addEventListener("message_created", () => {
          void queryClient.invalidateQueries({ queryKey: ["messages"] });
          void queryClient.invalidateQueries({ queryKey: ["reviews"] });
          void queryClient.invalidateQueries({ queryKey: ["submissions"] });
          void queryClient.invalidateQueries({ queryKey: ["notifications"] });
        });

        source.onerror = () => {
          setConnected(false);
          source?.close();
          source = null;
          scheduleReconnect();
        };
      } catch (err) {
        setConnected(false);
        // Logged out: retrying would hammer the API until the user signs in.
        if (isAxiosError(err) && err.response?.status === 401) return;
        scheduleReconnect();
      }
    }

    void connect();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      source?.close();
      setConnected(false);
    };
  }, [enabled, queryClient]);

  return { connected };
}
