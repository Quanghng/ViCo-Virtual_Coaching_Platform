import { expect, test, type Page } from "@playwright/test";

import type { FeedItem, UserRole } from "../lib/api/types";

const thumbnail = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#3a6b52"/><path d="M0 7h16M8 0v9" stroke="#fff" stroke-width=".1"/></svg>`;
const clip = (n: number, title: string): FeedItem => ({
  submission_id: `s${n}`, media_asset_id: `a${n}`, member_id: `m${n}`, member_name: "Cleo Member", coach_id: null, coach_name: null, title, is_public: true, is_review_public: false, status: "READY",
  created_at: "2026-12-29T12:00:00", duration_seconds: 12.5, thumbnail_url: `https://storage.example/${n}.svg`, member_avatar_url: null, sport: "BADMINTON", helpful_count: 2, is_helpful: false, comment_count: 1,
});

async function mockApi(page: Page, role: UserRole, claimStatus = 200) {
  let feed: FeedItem[] = [clip(1, "Backhand clear from the rear court"), clip(2, "Smash"), { ...clip(3, "Net footwork"), coach_id: "other", coach_name: "Ana Coach", status: "REVIEWED" }];
  let claimed: object = { id: "s2", member_id: "m2", coach_id: "me", member_name: "Cleo Member", coach_name: "Tia Coach", coach_is_verified: false, conversation_id: "c", title: "Smash", is_public: true, is_review_public: false, status: "READY", media_asset: null, created_at: "2026-12-29T12:00:00", updated_at: "2026-12-29T12:00:00" };
  if (role === "MEMBER") claimed = { ...claimed, member_id: "me", coach_id: "other", status: "REVIEWED" };
  await page.route("https://storage.example/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: thumbnail }));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (path === "/api/v1/users/me") return route.fulfill({ json: { id: "me", role, email: "me@example.test", full_name: "Tia Coach", is_active: true } });
    if (path === "/api/v1/feed") return route.fulfill({ json: feed });
    if (path === "/api/v1/submissions/s2") {
      if (route.request().method() === "PATCH") claimed = { ...claimed, ...route.request().postDataJSON() };
      return route.fulfill({ json: claimed });
    }
    if (path === "/api/v1/feed/s2/claim") {
      if (route.request().method() === "DELETE") return route.fulfill({ status: 204 });
      feed = feed.filter((item) => item.submission_id !== "s2");
      return route.fulfill({ status: claimStatus, json: claimed });
    }
    return route.fulfill({ status: 503, json: {} });
  });
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("a coach picks a clip from the feed and gives it back", async ({ page }, testInfo) => {
  await mockApi(page, "COACH");
  await page.goto("/feed");
  await expect(page.getByRole("heading", { name: "Smash" })).toBeVisible();
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("feed.png"), fullPage: true });
  await page.getByRole("button", { name: "Play Smash" }).click();
  await expect(page.getByLabel("Submission clip")).toBeFocused();
  await page.getByRole("button", { name: "Give feedback on Smash" }).click();
  await expect(page).toHaveURL(/\/submissions\/s2$/);
  await page.getByRole("button", { name: "Give back" }).click();
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("give-back.png"), fullPage: true });
  await page.getByRole("button", { name: "Yes, give it back" }).click();
  await expect(page).toHaveURL(/\/feed$/);
});

test("a member makes a reviewed clip private", async ({ page }, testInfo) => {
  await mockApi(page, "MEMBER");
  await page.goto("/submissions/s2");
  await page.getByRole("button", { name: "Make private" }).click();
  await expect(page.getByRole("button", { name: "Make public" })).toBeVisible();
  await expect(page.getByText(/This clip is private/)).toBeVisible();
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("private.png"), fullPage: true });
});

test("a coach who is too late sees why and the clip leaves the feed", async ({ page }) => {
  await mockApi(page, "COACH", 404);
  await page.goto("/feed");
  await page.getByRole("button", { name: "Give feedback on Smash" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("no longer in the feed");
  await expect(page.getByRole("heading", { name: "Smash" })).toHaveCount(0);
});

test("the navigation fits for every role", async ({ page }) => {
  await mockApi(page, "ADMIN");
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/feed");
  await expect(page.getByRole("link", { name: "Users" })).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test("a member chooses the feed for a new clip", async ({ page }, testInfo) => {
  await mockApi(page, "MEMBER");
  await page.goto("/submissions");
  await page.getByLabel("The feed").check();
  await expect(page.getByText(/Everyone signed in to ViCo can watch/)).toBeVisible();
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("new.png"), fullPage: true });
});
