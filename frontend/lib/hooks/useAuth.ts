"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";

import { apiClient } from "@/lib/api/client";
import { rateLimitMessage } from "@/lib/api/rateLimit";
import type { User, UserRole } from "@/lib/api/types";
import { clearAccessToken } from "@/lib/auth/token";

export interface RegisterInput {
  email: string;
  password: string;
  full_name: string;
  role: Exclude<UserRole, "ADMIN">;
}

export function authErrorMessage(error: unknown): string {
  if (isAxiosError(error)) {
    switch (error.response?.status) {
      case 401: return "Incorrect email or password.";
      case 403: return "This account is inactive or not allowed.";
      case 409: return "That email is already registered.";
      case 422: return "Check your name and email, and use a password of 8-72 characters.";
    }
  }
  return rateLimitMessage(error) ?? "Could not reach the service. Please try again.";
}

export function useRegister() {
  return useMutation({
    mutationFn: async (input: RegisterInput) => {
      const { data } = await apiClient.post<User>("/api/v1/auth/register", input);
      return data;
    },
  });
}

/** Drops the token and every cached query so the next user never sees stale data. */
export function useLogout() {
  const queryClient = useQueryClient();
  return () => {
    clearAccessToken();
    queryClient.getMutationCache().clear();
    // Unlike clear(), this also tells mounted screens that their data is gone.
    void queryClient.resetQueries();
  };
}
