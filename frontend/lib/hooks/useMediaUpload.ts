"use client";

import { useCallback, useRef, useState } from "react";

import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import axios from "axios";

import { apiClient } from "@/lib/api/client";
import type { UploadTicket } from "@/lib/api/types";

export type UploadPhase =
  | "idle"
  | "requesting"
  | "uploading"
  | "uploaded"
  | "error";

export interface UploadResult {
  assetId: string;
  storageKey: string;
}

export interface UseMediaUploadResult {
  upload: (file: File) => Promise<UploadResult>;
  cancel: () => void;
  reset: () => void;
  phase: UploadPhase;
  /** 0–100, based on bytes actually sent to object storage. */
  progress: number;
  assetId: string | null;
  error: Error | null;
  isUploading: boolean;
}

async function requestTicket(file: File, submissionId?: string): Promise<UploadTicket> {
  const { data } = await apiClient.post<UploadTicket>(
    "/api/v1/media/request-upload",
    {
      filename: file.name,
      mime_type: file.type,
      size_bytes: file.size,
      ...(submissionId ? { submission_id: submissionId } : {}),
    },
  );
  return data;
}

/**
 * Direct-to-storage upload: request a presigned URL, then PUT the bytes
 * straight to object storage. Media never transits the FastAPI API.
 */
export function useMediaUpload(submissionId?: string): UseMediaUploadResult {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<UploadPhase>("idle");
  const [progress, setProgress] = useState(0);
  const [assetId, setAssetId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const mutation: UseMutationResult<UploadResult, Error, File> = useMutation({
    mutationFn: async (file: File): Promise<UploadResult> => {
      setPhase("requesting");
      setProgress(0);

      const ticket = await requestTicket(file, submissionId);
      setAssetId(ticket.asset_id);
      setPhase("uploading");

      const controller = new AbortController();
      abortRef.current = controller;

      // Bare axios, not apiClient: the bearer interceptor would break the S3 signature.
      await axios.put(ticket.upload_url, file, {
        headers: ticket.required_headers,
        signal: controller.signal,
        timeout: 0,
        onUploadProgress: (event) => {
          const total = event.total ?? file.size;
          if (total > 0) {
            setProgress(Math.round((event.loaded / total) * 100));
          }
        },
      });

      // Storage now fires an ObjectCreated webhook; the backend flips the asset
      // to UPLOADED. Processing status arrives over the SSE stream.
      setPhase("uploaded");
      setProgress(100);
      return { assetId: ticket.asset_id, storageKey: ticket.storage_key };
    },
    onError: () => setPhase("error"),
    onSettled: () => {
      if (submissionId) {
        void queryClient.invalidateQueries({ queryKey: ["submissions"] });
      }
    },
  });

  const cancel = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const reset = useCallback(() => {
    abortRef.current = null;
    setPhase("idle");
    setProgress(0);
    setAssetId(null);
    mutation.reset();
  }, [mutation]);

  return {
    upload: mutation.mutateAsync,
    cancel,
    reset,
    phase,
    progress,
    assetId,
    error: mutation.error,
    isUploading: phase === "requesting" || phase === "uploading",
  };
}
