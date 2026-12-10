import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import AdminPage from "@/app/admin/page";
import ProfilePage from "@/app/profile/page";
import { apiClient } from "@/lib/api/client";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

beforeEach(() => { vi.mocked(apiClient.get).mockReset(); vi.mocked(apiClient.post).mockReset(); });

it("signs up, then signs in with the same credentials", async () => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 401 } });
  vi.mocked(apiClient.post).mockResolvedValue({ data: { access_token: "t" } });
  wrap(<ProfilePage />);
  fireEvent.click(screen.getByRole("tab", { name: "Sign up" }));
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "TRAINER" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "t@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "supersecret123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(2));
  expect(vi.mocked(apiClient.post).mock.calls[0]).toEqual(["/api/v1/auth/register", { email: "t@example.com", password: "supersecret123", full_name: undefined, role: "TRAINER" }]);
  expect(vi.mocked(apiClient.post).mock.calls[1][0]).toBe("/api/v1/auth/login");
});

it("shows the user id after sign-in", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { id: "user-uuid", email: "c@example.com", full_name: null, role: "CLIENT", is_active: true } });
  wrap(<ProfilePage />);
  expect(await screen.findByText("user-uuid")).toBeTruthy();
});

it("lists users for admins and requests nothing for non-admins", async () => {
  vi.mocked(apiClient.get).mockImplementation(async (url) => url === "/api/v1/users/me"
    ? { data: { id: "a", email: "a@example.com", full_name: null, role: "ADMIN", is_active: true } }
    : { data: [{ id: "u1", email: "u1@example.com", full_name: "One", role: "CLIENT", is_active: false }] });
  const { unmount } = wrap(<AdminPage />);
  expect(await screen.findByText("u1@example.com")).toBeTruthy();
  unmount();

  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockResolvedValue({ data: { id: "c", email: "c@example.com", full_name: null, role: "CLIENT", is_active: true } });
  wrap(<AdminPage />);
  expect(await screen.findByText("Admins only.")).toBeTruthy();
  expect(vi.mocked(apiClient.get).mock.calls.map((c) => c[0])).toEqual(["/api/v1/users/me"]);
});
