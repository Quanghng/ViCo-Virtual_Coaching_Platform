import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";

import AdminPage from "@/app/admin/page";
import ProfilePage from "@/app/profile/page";
import { apiClient } from "@/lib/api/client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

beforeEach(() => { vi.mocked(apiClient.get).mockReset(); vi.mocked(apiClient.post).mockReset(); vi.mocked(apiClient.put).mockReset(); vi.mocked(apiClient.delete).mockReset(); });

it("signs up, then signs in with the same credentials", async () => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 401 } });
  vi.mocked(apiClient.post).mockResolvedValue({ data: { access_token: "t" } });
  wrap(<ProfilePage />);
  fireEvent.click(screen.getByRole("tab", { name: "Sign up" }));
  expect(screen.getByLabelText<HTMLInputElement>("Full name").required).toBe(true);
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: " Tia Coach " } });
  expect(within(screen.getByLabelText("Role")).getAllByRole("option").map((o) => o.textContent)).toEqual(["I want feedback", "I give feedback"]);
  fireEvent.change(screen.getByLabelText("Role"), { target: { value: "COACH" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "t@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "supersecret123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(2));
  expect(vi.mocked(apiClient.post).mock.calls[0]).toEqual(["/api/v1/auth/register", { email: "t@example.com", password: "supersecret123", full_name: "Tia Coach", role: "COACH" }]);
  expect(vi.mocked(apiClient.post).mock.calls[1][0]).toBe("/api/v1/auth/login");
});

it("returns to an empty sign-in form on sign-out and drops cached data", async () => {
  let signedIn = false;
  vi.mocked(apiClient.get).mockImplementation(async () => {
    if (!signedIn) throw { isAxiosError: true, response: { status: 401 } };
    return { data: { id: "c", email: "c@example.com", full_name: "Cleo", role: "MEMBER", is_active: true } };
  });
  vi.mocked(apiClient.post).mockImplementation(async () => { signedIn = true; return { data: { access_token: "t" } }; });
  const client = new QueryClient();
  client.setQueryData(["submissions", "c"], ["private"]);
  render(<QueryClientProvider client={client}><ProfilePage /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "c@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "supersecret123" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const signOut = await screen.findByRole("button", { name: "Sign out" });
  signedIn = false;
  fireEvent.click(signOut);
  expect((await screen.findByLabelText<HTMLInputElement>("Password")).value).toBe("");
  expect(screen.getByLabelText<HTMLInputElement>("Email").value).toBe("");
  expect(screen.queryByText("Cleo")).toBeNull();
  expect(client.getQueryData(["submissions", "c"])).toBeUndefined();
  expect(client.getMutationCache().getAll()).toEqual([]);
});

it("shows a member's account without a coach profile", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ data: { id: "user-uuid", email: "c@example.com", full_name: "Cleo", role: "MEMBER", is_active: true } });
  wrap(<ProfilePage />);
  expect(await screen.findByText("Cleo")).toBeTruthy();
  expect(screen.getByText("Member")).toBeTruthy();
  expect(screen.queryByText("MEMBER")).toBeNull();
  expect(screen.queryByText("user-uuid")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Coach profile" })).toBeNull();
});

it("lets an unapproved coach edit their profile", async () => {
  const profile = { id: "t", full_name: "Tia", specialization: "Squats", bio: null, is_approved: false, is_verified: false };
  vi.mocked(apiClient.get).mockImplementation(async (url) => url === "/api/v1/users/me"
    ? { data: { id: "t", email: "t@example.com", full_name: "Tia", role: "COACH", is_active: true } }
    : { data: profile });
  vi.mocked(apiClient.put).mockResolvedValue({ data: { ...profile, full_name: "Tia Ray" } });
  wrap(<ProfilePage />);
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: " Tia Ray " } });
  expect(screen.getByText(/Waiting for approval/)).toBeTruthy();
  expect(screen.getByText(/^Not verified/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
  expect(await screen.findByText("Profile saved.")).toBeTruthy();
  expect(apiClient.put).toHaveBeenCalledWith("/api/v1/coaches/me", { full_name: "Tia Ray", specialization: "Squats", bio: null });
});

it("shows verified coaches their badge", async () => {
  vi.mocked(apiClient.get).mockImplementation(async (url) => url === "/api/v1/users/me"
    ? { data: { id: "t", email: "t@example.com", full_name: "Tia", role: "COACH", is_active: true } }
    : { data: { id: "t", full_name: "Tia", specialization: null, bio: null, is_approved: true, is_verified: true } });
  wrap(<ProfilePage />);
  expect(await screen.findByText("Verified")).toBeTruthy();
  expect(screen.queryByText(/^Not verified/)).toBeNull();
});

it("verifies approved coaches and removes the badge from the admin board", async () => {
  let verified = false;
  const coach = { full_name: "Tia", role: "COACH", is_active: true };
  vi.mocked(apiClient.get).mockImplementation(async (url) => url === "/api/v1/users/me"
    ? { data: { id: "a", email: "a@example.com", full_name: null, role: "ADMIN", is_active: true } }
    : { data: [
      { ...coach, id: "t1", email: "t1@example.com", is_approved_coach: true, is_verified_coach: verified },
      { ...coach, id: "t2", email: "t2@example.com", is_approved_coach: false, is_verified_coach: false },
    ] });
  vi.mocked(apiClient.post).mockImplementation(async () => { verified = true; return { data: "" }; });
  vi.mocked(apiClient.delete).mockImplementation(async () => { verified = false; return { data: "" }; });
  wrap(<AdminPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Verify t1@example.com" }));
  expect(screen.queryByRole("button", { name: "Verify t2@example.com" })).toBeNull();
  const remove = await screen.findByRole("button", { name: "Remove verified badge from t1@example.com" });
  expect(screen.getByText("Verified")).toBeTruthy();
  expect(apiClient.post).toHaveBeenCalledWith("/api/v1/coaches/t1/verify");
  fireEvent.click(remove);
  expect(await screen.findByRole("button", { name: "Verify t1@example.com" })).toBeTruthy();
  expect(apiClient.delete).toHaveBeenCalledWith("/api/v1/coaches/t1/verify");
});

it("approves a coach from the admin board", async () => {
  let approved = false;
  vi.mocked(apiClient.get).mockImplementation(async (url) => url === "/api/v1/users/me"
    ? { data: { id: "a", email: "a@example.com", full_name: null, role: "ADMIN", is_active: true } }
    : { data: [
      { id: "t1", email: "t1@example.com", full_name: "Tia", role: "COACH", is_active: true, is_approved_coach: approved },
      { id: "c1", email: "c1@example.com", full_name: "Cleo", role: "MEMBER", is_active: true, is_approved_coach: false },
    ] });
  vi.mocked(apiClient.post).mockImplementation(async () => { approved = true; return { data: "" }; });
  wrap(<AdminPage />);
  const button = await screen.findByRole("button", { name: "Approve t1@example.com" });
  expect(screen.queryByRole("button", { name: "Approve c1@example.com" })).toBeNull();
  expect(screen.getByRole("cell", { name: "Coach" })).toBeTruthy();
  expect(screen.getByRole("cell", { name: "Member" })).toBeTruthy();
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull());
  expect(apiClient.post).toHaveBeenCalledWith("/api/v1/coaches/t1/approve");
});

it("lists users for admins and requests nothing for non-admins", async () => {
  vi.mocked(apiClient.get).mockImplementation(async (url) => url === "/api/v1/users/me"
    ? { data: { id: "a", email: "a@example.com", full_name: null, role: "ADMIN", is_active: true } }
    : { data: [{ id: "u1", email: "u1@example.com", full_name: "One", role: "MEMBER", is_active: false }] });
  const { unmount } = wrap(<AdminPage />);
  expect(await screen.findByText("u1@example.com")).toBeTruthy();
  unmount();

  vi.mocked(apiClient.get).mockReset();
  vi.mocked(apiClient.get).mockResolvedValue({ data: { id: "c", email: "c@example.com", full_name: null, role: "MEMBER", is_active: true } });
  wrap(<AdminPage />);
  expect(await screen.findByText("Admins only.")).toBeTruthy();
  expect(vi.mocked(apiClient.get).mock.calls.map((c) => c[0])).toEqual(["/api/v1/users/me"]);
});

const limited = { isAxiosError: true, response: { status: 429, headers: { "retry-after": "840" } } };

it("says when to retry after too many sign-ins", async () => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 401 } });
  vi.mocked(apiClient.post).mockRejectedValue(limited);
  wrap(<ProfilePage />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "t@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "supersecret123" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  expect((await screen.findByRole("alert")).textContent).toBe("Too many attempts. Try again in 14 minutes.");
});

it("shows the sign-in error when the account was created but signing in failed", async () => {
  vi.mocked(apiClient.get).mockRejectedValue({ isAxiosError: true, response: { status: 401 } });
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(limited);
  wrap(<ProfilePage />);
  fireEvent.click(screen.getByRole("tab", { name: "Sign up" }));
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Tia" } });
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "t@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "supersecret123" } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Try again in 14 minutes");
});
