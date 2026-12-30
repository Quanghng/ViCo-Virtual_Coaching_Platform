import { expect, test, type Page } from "@playwright/test";

import type { Comment, FeedItem, Person } from "../lib/api/types";

const picture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#3a6b52"/><path d="M0 7h16M8 0v9" stroke="#fff" stroke-width=".1"/></svg>`;
const photo = "https://storage.example/photo.svg";
const clip: FeedItem = { submission_id: "s1", media_asset_id: "a1", member_id: "cleo", member_name: "Cleo Martin", member_avatar_url: photo, coach_id: null, coach_name: null, title: "Jump smash from the back", sport: "BADMINTON", is_public: true, is_review_public: false, status: "READY", created_at: "2026-12-29T12:00:00", duration_seconds: 14, thumbnail_url: "https://storage.example/1.svg", helpful_count: 3, is_helpful: false, comment_count: 2 };
const comment = (id: string, over: Partial<Comment>): Comment => ({ id, author: { id: "tia", full_name: "Tia Nguyen", role: "COACH", avatar_url: null }, content: "Your elbow stays high until the hit, which is why this one is so fast.", created_at: "2026-12-29T13:00:00", helpful_count: 1, is_helpful: false, replies: [], ...over });
const cleo: Person = { id: "cleo", full_name: "Cleo Martin", role: "MEMBER", joined_at: "2026-03-05T12:00:00", level: null, goals: null, specialization: null, bio: null, is_approved: false, is_verified: false, avatar_url: photo, is_following: false, can_thank: false, numbers: null };

async function mockApi(page: Page) {
  const comments = [comment("c1", { replies: [comment("c2", { author: { id: "cleo", full_name: "Cleo Martin", role: "MEMBER", avatar_url: photo }, content: "Thank you!" })] })];
  let avatar: string | null = null;
  const sent: { feed: URLSearchParams[]; photo: Buffer | null } = { feed: [], photo: null };
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  await page.route("https://storage.example/**", (route) => {
    if (route.request().method() === "PUT") sent.photo = route.request().postDataBuffer();
    return route.fulfill({ contentType: "image/svg+xml", body: picture, headers: cors });
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    switch (url.pathname) {
      case "/api/v1/users/me": return route.fulfill({ json: { id: "me", role: "MEMBER", email: "me@example.test", full_name: "Ben Ortiz", is_active: true, avatar_url: avatar } });
      case "/api/v1/users/me/avatar":
        if (method === "POST") return route.fulfill({ status: 201, json: { avatar_id: "p", upload_url: "https://storage.example/upload", required_headers: { "Content-Type": "image/jpeg" } } });
        avatar = method === "PUT" ? photo : null;
        return route.fulfill({ status: 204 });
      case "/api/v1/feed": sent.feed.push(url.searchParams); return route.fulfill({ json: [clip] });
      case "/api/v1/feed/s1": return route.fulfill({ json: { ...clip, comment_count: comments.length + 1 } });
      case "/api/v1/people/cleo/progress": return route.fulfill({ json: [] });
      case "/api/v1/people/cleo": return route.fulfill({ json: cleo });
      case "/api/v1/feed/s1/comments":
        if (method === "GET") return route.fulfill({ json: comments });
        comments.unshift(comment("c3", { content: request.postDataJSON().content, helpful_count: 0, author: { id: "me", full_name: "Ben Ortiz", role: "MEMBER", avatar_url: null } }));
        return route.fulfill({ status: 204 });
      case "/api/v1/feed/s1/helpful":
      case "/api/v1/people/cleo/follow": return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 503, json: {} });
  });
  return sent;
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const colorScheme of ["light", "dark"] as const) {
  test(`from the feed to a comment and a follow (${colorScheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    const sent = await mockApi(page);
    await page.goto("/feed");
    await page.getByRole("button", { name: /^Helpful 3/ }).click();
    await expect(page.getByRole("button", { name: /^Helpful 4/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("navigation", { name: "Sports" }).getByRole("link", { name: "Badminton" }).click();
    await expect(page).toHaveURL(/sport=BADMINTON$/);
    await page.getByLabel("Following").check();
    await expect.poll(() => [sent.feed.at(-1)!.get("sport"), sent.feed.at(-1)!.get("following")]).toEqual(["BADMINTON", "true"]);
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("feed.png"), fullPage: true });

    await page.getByRole("link", { name: /2 comments/ }).click();
    // The dev server compiles the page on its first visit.
    await expect(page.getByText("Thank you!")).toBeVisible({ timeout: 30_000 });
    await page.getByLabel("Your comment").fill("What racket is that?");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await expect(page.getByText("What racket is that?")).toBeVisible();
    await page.getByRole("button", { name: "Reply to Tia Nguyen" }).click();
    await expect(page.getByLabel("Reply to Tia Nguyen", { exact: true }).last()).toBeFocused();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("clip.png"), fullPage: true });

    await page.getByRole("link", { name: "Cleo Martin" }).first().click();
    await page.getByRole("button", { name: "Follow", exact: true }).click();
    await expect(page.getByRole("button", { name: "Unfollow" })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("profile.png"), fullPage: true });
  });
}

test("a photo is cropped to a small JPEG in the browser, then removed", async ({ page }, testInfo) => {
  const sent = await mockApi(page);
  await page.goto("/profile");
  await page.getByLabel("Add a photo").setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await expect(page.getByText(/could not be read as a photo/)).toBeVisible();
  const png = await page.screenshot();
  await page.getByLabel("Add a photo").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("Photo saved.")).toBeVisible();
  expect(sent.photo!.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  expect(sent.photo!.length).toBeLessThan(512 * 1024);
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("account.png"), fullPage: true });
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByText("Photo removed.")).toBeVisible();
});
