import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import type { User, UserRole } from "@/lib/api/types";

export const currentUserQueryKey = ["users", "me"] as const;

export const roleLabels: Record<UserRole, string> = { MEMBER: "Member", COACH: "Coach", ADMIN: "Admin" };

async function fetchCurrentUser(): Promise<User> {
  const { data } = await apiClient.get<User>("/api/v1/users/me");
  return data;
}

export function useCurrentUser(): UseQueryResult<User, Error> {
  return useQuery({
    queryKey: currentUserQueryKey,
    queryFn: fetchCurrentUser,
    staleTime: 60_000,
    retry: false,
  });
}
