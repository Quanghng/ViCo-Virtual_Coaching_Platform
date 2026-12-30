import { expect, test, type Page } from "@playwright/test";

import type { FeedItem, Person } from "../lib/api/types";

const thumbnail = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#3a6b52"/><path d="M0 7h16M8 0v9" stroke="#fff" stroke-width=".1"/></svg>`;
const tia: Person = { id: "tia", full_name: "Tia Nguyen", role: "COACH", joined_at: "2026-03-05T12:00:00", level: null, goals: null, specialization: "Footwork and net play", bio: "I played doubles for ten years and now help people move better on court.", is_approved: true, is_verified: true, avatar_url: null, is_following: false, can_thank: true, numbers: { reviews: 42, people_helped: 18, clips_posted: null } };
const cleo: Person = { ...tia, id: "cleo", full_name: "Cleo Martin", role: "MEMBER", level: "Beginner", goals: "Landing softly after a smash.", specialization: null, bio: null, is_approved: false, is_verified: false, numbers: { reviews: 3, people_helped: null, clips_posted: 4 } };
const clip = (n: number, title: string, over: Partial<FeedItem> = {}): FeedItem => ({
  submission_id: `s${n}`, media_asset_id: `a${n}`, member_id: "cleo", member_name: "Cleo Martin", coach_id: "tia", coach_name: "Tia Nguyen", title, is_public: true, is_review_public: n === 1, status: "REVIEWED",
  created_at: "2026-12-21T12:00:00", duration_seconds: 14, thumbnail_url: `https://storage.example/${n}.svg`, member_avatar_url: null, sport: "BADMINTON", helpful_count: 2, is_helpful: false, comment_count: 1, ...over,
});

async function mockApi(page: Page) {
  let pair: FeedItem[] = [];
  const thanks = [{ author_id: "ben", author_name: "Ben Ortiz", author_avatar_url: null, content: "The drawing on my grip changed everything.", created_at: "2026-12-28T12:00:00" }];
  await page.route("https://storage.example/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: thumbnail }));
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    switch (url.pathname) {
      case "/api/v1/users/me": return route.fulfill({ json: { id: "cleo", role: "MEMBER", email: "cleo@example.test", full_name: "Cleo Martin", is_active: true } });
      case "/api/v1/people/tia": return route.fulfill({ json: tia });
      case "/api/v1/people/cleo": return route.fulfill({ json: cleo });
      case "/api/v1/people/cleo/progress": return route.fulfill({ json: pair });
      case "/api/v1/users/me/progress": pair = [clip(2, "Split step before the drop"), clip(1, "Jump smash from the back")]; return route.fulfill({ status: 204 });
      case "/api/v1/people/tia/thanks":
        if (route.request().method() === "GET") return route.fulfill({ json: thanks });
        thanks.unshift({ author_id: "cleo", author_name: "Cleo Martin", author_avatar_url: null, content: route.request().postDataJSON().content, created_at: "2026-12-29T12:00:00" });
        return route.fulfill({ status: 204 });
      case "/api/v1/feed/s1": return route.fulfill({ json: clip(1, "Jump smash from the back") });
      case "/api/v1/feed/s1/comments": return route.fulfill({ json: [] });
      case "/api/v1/reviews/s1": return route.fulfill({ json: { id: "r", submission_id: "s1", coach_id: "tia", feedback: "Your timing is much better.", annotations: [{ id: "n", timestamp_seconds: 2.5, content: "Elbow stays high here.", shapes: [], created_at: "2026-12-21T12:00:00" }], created_at: "2026-12-21T12:00:00", updated_at: "2026-12-21T12:00:00" } });
      case "/api/v1/coaches": return route.fulfill({ json: [tia] });
      case "/api/v1/submissions": return route.fulfill({ json: [] });
      case "/api/v1/feed": return route.fulfill({ json: [clip(1, "Jump smash from the back"), clip(2, "Split step before the drop"), ...(url.searchParams.get("person_id") === "cleo" ? [clip(3, "Backhand attempt", { is_public: false })] : [])] });
    }
    return route.fulfill({ status: 503, json: {} });
  });
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const colorScheme of ["light", "dark"] as const) {
  test(`names lead to profiles, and a profile to a new clip for that coach (${colorScheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await mockApi(page);
    await page.goto("/feed");
    await page.getByRole("link", { name: "Tia Nguyen" }).first().click();
    // The dev server compiles the page on its first visit.
    await expect(page).toHaveURL(/\/people\/tia$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Clips Tia Nguyen reviewed" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Jump smash from the back" })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("coach.png"), fullPage: true });

    await page.getByRole("link", { name: "Your profile" }).click();
    await expect(page.getByText(/^Private/)).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("own.png"), fullPage: true });

    await page.goto("/people/tia");
    await page.getByRole("link", { name: "Send a clip" }).click();
    await expect(page.getByLabel("Coach", { exact: true })).toHaveValue("tia");
    await expect(page.getByLabel("Title")).toBeFocused();
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`a shared review, a thank-you and a before and after (${colorScheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await mockApi(page);
    await page.goto("/people/tia");
    await page.getByLabel("Thank Tia Nguyen").fill("Thank you, my landing is quiet now.");
    await page.getByRole("button", { name: "Say thanks" }).click();
    await expect(page.getByText("Thank you, my landing is quiet now.")).toBeVisible();
    await expect(page.getByLabel("Thank Tia Nguyen")).toHaveCount(0);
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("thanks.png"), fullPage: true });

    await page.getByRole("link", { name: /^Read the review/ }).click();
    await expect(page.getByText("Your timing is much better.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Elbow stays high here.")).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("review.png"), fullPage: true });

    await page.goto("/people/cleo");
    await page.getByRole("button", { name: "Choose two clips" }).click();
    await page.getByRole("button", { name: "Before: Split step before the drop" }).click();
    await page.getByRole("button", { name: "After: Jump smash from the back" }).click();
    await page.screenshot({ path: testInfo.outputPath("choosing.png") });
    await page.getByRole("button", { name: "Pin both" }).click();
    await expect(page.getByRole("heading", { name: /^Before,/ })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("progress.png"), fullPage: true });
  });
}
