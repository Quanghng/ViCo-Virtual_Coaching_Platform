"use client";

import { useQuery } from "@tanstack/react-query";

import type { MediaUpdatedData } from "@/lib/api/types";
import { mediaStatusKey } from "@/lib/hooks/useRealtimeEvents";

/**
 * Reads the realtime-populated cache entry for an asset. There is no
 * GET /api/v1/media/{id} yet, so the query never fetches — the SSE stream is
 * the only writer.
 */
export function useMediaStatus(assetId: string | null): MediaUpdatedData | null {
  const { data } = useQuery<MediaUpdatedData | null>({
    queryKey: mediaStatusKey(assetId ?? "none"),
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  return assetId ? (data ?? null) : null;
}
