import { expect, test, type Page } from "@playwright/test";

import type { Notification } from "../lib/api/types";

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().replace("Z", "");
const entry = (id: string, minutes: number, over: Partial<Notification>): Notification => ({
  id, type: "MESSAGE", actor_id: "tia", actor_name: "Tia Coach", submission_id: "s1", submission_title: "Backhand clear from the rear court", is_read: false, created_at: ago(minutes), ...over,
});

async function mockApi(page: Page) {
  let items = [
    entry("n3", 3, {}),
    entry("n2", 130, { type: "REVIEW_SUBMITTED", submission_id: "s2", submission_title: "Smash" }),
    entry("n1", 3000, { type: "CLIP_FAILED", actor_name: null, submission_id: "s3", submission_title: "Net footwork", is_read: true }),
  ];
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (path === "/api/v1/users/me") return route.fulfill({ json: { id: "me", role: "ADMIN", email: "me@example.test", full_name: "Cleo Member", is_active: true } });
    if (path === "/api/v1/feed") return route.fulfill({ json: [] });
    if (path === "/api/v1/notifications") return route.fulfill({ json: items });
    if (path === "/api/v1/notifications/read") {
      const { ids } = route.request().postDataJSON() as { ids: string[] };
      items = items.map((item) => ids.includes(item.id) ? { ...item, is_read: true } : item);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 503, json: {} });
  });
  return { add: (item: Notification) => { items = [item, ...items]; } };
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const scheme of ["light", "dark"] as const) {
  test(`the list opens, closes and leads to the clip (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockApi(page);
    await page.goto("/feed");
    const panel = page.getByRole("dialog", { name: "Notifications" });
    const bell = page.getByRole("button", { name: "Notifications, 2 unread" });
    await expect(bell).toBeVisible();
    await expect(panel).toBeHidden();
    await bell.click();
    await expect(panel).toBeVisible();
    await expect(panel.getByText("3 minutes ago")).toBeVisible();
    expect(await fits(page)).toBe(true);
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath(`list-${scheme}.png`) });
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await bell.click();
    await panel.getByRole("link", { name: /Feedback from Tia Coach is ready/ }).click();
    await expect(page).toHaveURL(/\/submissions\/s2$/);
    await expect(panel).toBeHidden();
    await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();
  });
}

test("a new notification appears as a toast", async ({ page }, testInfo) => {
  await page.clock.install();
  const api = await mockApi(page);
  await page.goto("/feed");
  await expect(page.getByRole("button", { name: "Notifications, 2 unread" })).toBeVisible();
  api.add(entry("n4", 0, { type: "CLIP_CLAIMED", submission_id: "s4", submission_title: "Drop shot" }));
  await page.clock.runFor(61_000);
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  await expect(dismiss).toBeVisible();
  await page.waitForTimeout(400); // The slide-in runs on real time.
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("toast.png") });
  await dismiss.click();
  await expect(dismiss).toBeHidden();
  await expect(page.getByRole("button", { name: "Notifications, 3 unread" })).toBeVisible();
});
