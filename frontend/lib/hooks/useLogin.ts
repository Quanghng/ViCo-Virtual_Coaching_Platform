import { useMutation, type UseMutationResult } from "@tanstack/react-query";

import { apiClient } from "@/lib/api/client";
import { setAccessToken } from "@/lib/auth/token";

interface LoginArgs {
  email: string;
  password: string;
}

interface LoginResponse {
  access_token: string;
  token_type: string;
}

async function login({ email, password }: LoginArgs): Promise<LoginResponse> {
  // Backend login is an OAuth2 form: the email goes in the "username" field.
  const form = new URLSearchParams();
  form.append("username", email);
  form.append("password", password);

  const { data } = await apiClient.post<LoginResponse>(
    "/api/v1/auth/login",
    form,
    { headers: { "Content-Type": "application/x-www-form-urlencoded" } },
  );
  setAccessToken(data.access_token);
  return data;
}

export function useLogin(): UseMutationResult<LoginResponse, Error, LoginArgs> {
  return useMutation({ mutationFn: login });
}
