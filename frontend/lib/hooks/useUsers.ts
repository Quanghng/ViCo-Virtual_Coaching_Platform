"use client";

import { useQuery } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { AdminUser } from "@/lib/api/types";

export const USER_PAGE_SIZE = 50;

export function useUsers(adminId: string | undefined, offset: number) {
  return useQuery({
    queryKey: ["users", adminId, "list", offset] as const,
    queryFn: async ({ signal }) => {
      const { data } = await apiClient.get<AdminUser[]>("/api/v1/users", {
        params: { limit: USER_PAGE_SIZE, offset },
        signal,
      });
      return data;
    },
    enabled: !!adminId,
    retry: false,
  });
}
