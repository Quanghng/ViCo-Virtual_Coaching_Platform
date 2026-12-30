import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { SiteNav } from "@/components/SiteNav";

const mocks = vi.hoisted(() => ({ user: vi.fn() }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: mocks.user }));
vi.mock("@/components/Notifications", () => ({ Notifications: () => <button>Bell</button> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/submissions/abc" }));

const signedIn = (role: string) => ({ data: { id: "u", role, email: "cleo@example.com", full_name: "Cleo Member" }, isError: false, isPending: false });
const names = () => screen.getAllByRole("link").map((link) => link.getAttribute("aria-label") ?? link.textContent);

beforeEach(() => mocks.user.mockReset());

it.each(["MEMBER", "COACH"])("shows a %s only their own links", (role) => {
  mocks.user.mockReturnValue(signedIn(role));
  render(<SiteNav />);
  expect(names()).toEqual(["ViCo", "Feed", "Submissions", "Your profile"]);
  expect(screen.getByRole("link", { name: "Your profile" }).getAttribute("href")).toBe("/people/u");
  expect(screen.getByRole("button", { name: "Bell" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Submissions" }).getAttribute("aria-current")).toBe("page");
});

it("adds the user board for admins", () => {
  mocks.user.mockReturnValue(signedIn("ADMIN"));
  render(<SiteNav />);
  expect(names()).toEqual(["ViCo", "Feed", "Submissions", "Users", "Account"]);
});

it("offers sign-in when the session is missing or expired, even with cached data", () => {
  mocks.user.mockReturnValue({ ...signedIn("ADMIN"), isError: true });
  render(<SiteNav />);
  expect(names()).toEqual(["ViCo", "Sign in"]);
  expect(screen.queryByRole("button", { name: "Bell" })).toBeNull();
});
