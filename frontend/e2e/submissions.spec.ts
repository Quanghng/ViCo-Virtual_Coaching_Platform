import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { AnnotationShape, Submission } from "../lib/api/types";

const coachId = "11111111-1111-1111-1111-111111111111";
const memberId = "22222222-2222-2222-2222-222222222222";
const submissionId = "33333333-3333-3333-3333-333333333333";
let storageServer: Server | undefined;

test.afterAll(async () => {
  if (storageServer) {
    storageServer.closeAllConnections();
    await new Promise<void>((resolve, reject) => storageServer!.close((error) => error ? reject(error) : resolve()));
    storageServer = undefined;
  }
});

test("member creates, uploads directly, and recovers persisted status on reload", async ({ page }, testInfo) => {
  const submission: Submission = {
    id: submissionId, member_id: memberId, coach_id: coachId, member_name: "Cleo Member", coach_name: "Tia Coach", coach_is_verified: true, conversation_id: "conversation",
    title: "Squat technique", sport: "BADMINTON", is_public: null, is_review_public: false, status: "DRAFT", media_asset: null,
    created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z",
  };
  let created = false;
  let linkedId: string | undefined;
  let storedBytes = 0;
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (path === "/api/v1/users/me") return route.fulfill({ json: { id: memberId, role: "MEMBER", email: "member@example.test", is_active: true } });
    if (path.startsWith("/api/v1/realtime")) return route.fulfill({ status: 503, json: { detail: "Offline" } });
    if (path === "/api/v1/coaches") return route.fulfill({ json: [{ id: coachId, full_name: "Tia Coach", specialization: "Squats", bio: "Ten years of coaching.", is_verified: true }] });
    if (path === "/api/v1/submissions" && route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({ coach_id: coachId, title: "Squat technique", sport: "BADMINTON" });
      created = true;
      return route.fulfill({ status: 201, json: submission });
    }
    if (path === "/api/v1/submissions") return route.fulfill({ json: created ? [submission] : [] });
    if (path === `/api/v1/submissions/${submissionId}`) return route.fulfill({ json: submission });
    if (path === "/api/v1/conversations/conversation/messages") return route.fulfill({ json: [] });
    if (path === "/api/v1/media/request-upload") {
      linkedId = route.request().postDataJSON().submission_id;
      submission.status = "PENDING";
      submission.media_asset = { id: "asset", status: "PENDING", mime_type: "video/mp4", original_filename: "clip.mp4", size_bytes: 4, created_at: submission.created_at };
      return route.fulfill({ status: 201, json: { asset_id: "asset", storage_key: "media/owner/asset/source.mp4", method: "PUT", required_headers: { "Content-Type": "video/mp4" }, upload_url: "https://storage.example/clip", expires_in: 900 } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.route("https://storage.example/**", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "PUT" } });
    expect(route.request().method()).toBe("PUT");
    expect(route.request().headers().authorization).toBeUndefined();
    storedBytes = route.request().postDataBuffer()?.length ?? 0;
    submission.status = "TRANSCODING";
    return route.fulfill({ status: 200, body: "" });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "My submissions" })).toBeVisible();
  await page.getByLabel("Title", { exact: true }).fill("Squat technique");
  await page.getByLabel("Coach", { exact: true }).selectOption({ label: "Tia Coach - Verified - Squats" });
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByText("Ten years of coaching.")).toBeVisible();
  await page.getByRole("button", { name: "Create submission" }).click();
  await expect(page).toHaveURL(new RegExp(`/submissions/${submissionId}$`));
  await expect(page.getByText("Tia Coach", { exact: true })).toBeVisible();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await page.getByLabel("Movement clip").setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: Buffer.from("clip") });
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByText("Processing", { exact: true })).toBeVisible();
  expect(linkedId).toBe(submissionId);
  expect(storedBytes).toBe(4);

  submission.status = "READY";
  submission.media_asset!.status = "READY";
  await page.reload();
  await expect(page.getByText("Ready for review", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("submission-detail.png"), fullPage: true });
  await page.getByRole("main").getByRole("link", { name: "Submissions", exact: true }).click();
  await expect(page.getByRole("link", { name: /Squat technique/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("submission-list.png"), fullPage: true });
  expect(pageErrors).toEqual([]);
});

test("coach sees assigned submissions without creation or upload controls", async ({ page }) => {
  const submission = { id: submissionId, member_id: memberId, coach_id: coachId, member_name: "Cleo Member", coach_name: "Tia Coach", conversation_id: "conversation", title: "Squat technique", status: "READY", media_asset: null, created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z" };
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/users/me") return route.fulfill({ json: { id: coachId, role: "COACH", email: "coach@example.test", is_active: true } });
    if (path === "/api/v1/submissions") return route.fulfill({ json: [submission] });
    if (path === `/api/v1/submissions/${submissionId}`) return route.fulfill({ json: submission });
    if (path === "/api/v1/conversations/conversation/messages") return route.fulfill({ json: [] });
    return route.fulfill({ status: 503, json: {} });
  });
  await page.goto("/submissions");
  await expect(page.getByRole("heading", { name: "Assigned submissions" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create submission" })).toHaveCount(0);
  await expect(page.getByText("From Cleo Member")).toBeVisible();
  await page.getByRole("link", { name: /Squat technique/ }).click();
  await expect(page.getByRole("heading", { name: "Squat technique" })).toBeVisible();
  await expect(page.getByLabel("Movement clip")).toHaveCount(0);
});

test("plays private HLS, seeks, and renews access without replacing the video", async ({ page }, testInfo) => {
  const segment = readFileSync(path.join(process.cwd(), "e2e/playback-segment.bin"));
  const playlist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:8\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:8.000,\nseg_000.ts\n#EXT-X-ENDLIST\n";
  let tickets = 0;
  let redirects = 0;
  let storageReads = 0;
  let postedTime: number | undefined;
  let postedShapes: AnnotationShape[] = [];
  let savedNotes: string[] = [];
  const mediaCredentials: (string | undefined)[] = [];
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("access_token", "test-login-token"));
  storageServer = createServer((request, response) => {
    mediaCredentials.push(request.headers.authorization);
    response.setHeader("Access-Control-Allow-Origin", "*");
    const url = new URL(request.url!, "http://localhost");
    if (url.searchParams.get("signed") !== "yes") {
      response.writeHead(403).end();
      return;
    }
    if (url.pathname.endsWith("index.m3u8")) {
      response.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" }).end(playlist);
      return;
    }
    storageReads++;
    response.writeHead(200, { "Content-Type": "video/mp2t" }).end(segment);
  });
  await new Promise<void>((resolve) => storageServer!.listen(0, "127.0.0.1", resolve));
  const storageOrigin = `http://127.0.0.1:${(storageServer.address() as AddressInfo).port}`;
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/api/v1/users/me") return route.fulfill({ json: { id: coachId, role: "COACH", email: "coach@example.test", is_active: true } });
    if (url.pathname === `/api/v1/submissions/${submissionId}`) return route.fulfill({ json: {
      id: submissionId, member_id: memberId, coach_id: coachId, member_name: "Cleo Member", coach_name: "Tia Coach", conversation_id: "conversation", title: "Playback test", status: "READY",
      created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z",
      media_asset: { id: "asset", status: "READY", original_filename: "test-pattern.mp4", mime_type: "video/mp4", size_bytes: segment.length },
    } });
    if (url.pathname === "/api/v1/conversations/conversation/messages") return route.fulfill({ json: [] });
    if (url.pathname === `/api/v1/reviews/${submissionId}` && route.request().method() === "PUT") {
      const { annotations, ...input } = route.request().postDataJSON();
      savedNotes = annotations.map((note: { content: string }) => note.content);
      return route.fulfill({ json: { ...input, id: "review", submission_id: submissionId, coach_id: coachId, created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z", annotations: annotations.map((note: object, index: number) => ({ ...note, id: `note-${index}`, created_at: "2026-09-08T12:00:00Z" })) }, headers: { "access-control-allow-origin": "*" } });
    }
    if (url.pathname === `/api/v1/reviews/${submissionId}`) return route.fulfill({ status: 404, json: { detail: "Review not found" } });
    if (url.pathname === "/api/v1/reviews") {
      const { annotations, ...input } = route.request().postDataJSON();
      postedTime = annotations[0].timestamp_seconds;
      postedShapes = annotations[0].shapes;
      return route.fulfill({ status: 201, json: { ...input, id: "review", coach_id: coachId, created_at: "2026-09-08T12:00:00Z", updated_at: "2026-09-08T12:00:00Z", annotations: [{ ...annotations[0], id: "note", created_at: "2026-09-08T12:00:00Z" }] } });
    }
    if (url.pathname === "/api/v1/media/asset/play") {
      expect(route.request().headers().authorization).toBe("Bearer test-login-token");
      tickets++;
      return route.fulfill({ json: { asset_id: "asset", playlist_url: `${storageOrigin}/index.m3u8?signed=yes`, thumbnail_url: null, segment_url_template: `${url.origin}/api/v1/media/asset/play/segments/{segment}?ticket=playback-${tickets}`, expires_in: 6 } });
    }
    if (url.pathname === "/api/v1/media/asset/play/segments/seg_000.ts") {
      expect(route.request().headers().authorization).toBeUndefined();
      expect(url.searchParams.get("ticket")).toMatch(/^playback-\d+$/);
      redirects++;
      return route.fulfill({ status: 307, headers: { location: `${storageOrigin}/seg_000.ts?signed=yes`, "access-control-allow-origin": "*" } });
    }
    return route.fulfill({ status: 503, json: {} });
  });

  await page.goto(`/submissions/${submissionId}`);
  const video = page.getByLabel("Submission clip");
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate((element: HTMLVideoElement) => { element.muted = true; return element.play(); });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0.5);
  await video.evaluate((element: HTMLVideoElement) => { element.pause(); element.currentTime = 5; });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.seeking && element.currentTime >= 5)).toBe(true);
  const source = await video.getAttribute("src");
  await expect.poll(() => tickets).toBeGreaterThanOrEqual(2);
  expect(await video.getAttribute("src")).toBe(source);
  expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThanOrEqual(5);
  expect(await video.evaluate((element: HTMLVideoElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    const context = canvas.getContext("2d")!;
    context.drawImage(element, 0, 0, 32, 18);
    const pixels = context.getImageData(0, 0, 32, 18).data;
    return new Set(pixels).size > 20;
  })).toBe(true);
  expect(redirects).toBeGreaterThan(0);
  expect(storageReads).toBeGreaterThan(0);
  expect(mediaCredentials.every((value) => value === undefined)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("playback.png"), fullPage: true });

  // The chat opens over the page and leaves the clip in sight on wide screens.
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  const chat = page.getByRole("region", { name: "Chat" });
  await expect(chat.getByLabel("Message")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("chat.png") });
  if (testInfo.project.name === "desktop") {
    const [clipBox, chatBox] = [(await video.boundingBox())!, (await chat.boundingBox())!];
    expect(chatBox.x).toBeGreaterThanOrEqual(clipBox.x + clipBox.width);
    await page.setViewportSize({ width: 900, height: 900 });
    await expect(chat.getByLabel("Message")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("chat-tablet.png") });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.screenshot({ path: testInfo.outputPath("chat-laptop.png") });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await chat.getByRole("button", { name: "Close chat" }).click();
  await expect(chat).toBeHidden();

  await page.getByLabel("Speed").selectOption("0.5");
  expect(await video.evaluate((element: HTMLVideoElement) => element.playbackRate)).toBe(0.5);

  await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 1; });
  await page.getByRole("button", { name: "Forward 5 seconds" }).click();
  expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeCloseTo(6);
  await page.getByRole("button", { name: "Back 5 seconds" }).click();
  expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeCloseTo(1);

  // The coach takes the time from the player; the saved note then seeks the video.
  await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 2.5; });
  await page.getByLabel("Feedback").fill("Good depth.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("0:02.5");
  await page.getByLabel("Annotation", { exact: true }).fill("Keep your heels down.");
  // The clip stays in sight while writing, also on a phone.
  await expect(video).toBeInViewport({ ratio: 0.9 });
  await page.screenshot({ path: testInfo.outputPath("note.png") });

  // Every tool, drawn on the paused frame. Points are fractions of the frame.
  await page.getByRole("button", { name: "Draw on this note" }).click();
  await expect(page.getByRole("button", { name: "Submit review" })).toBeDisabled();
  await expect(video).not.toHaveAttribute("controls");
  const area = page.getByRole("img", { name: "Drawing area" });
  const drag = async (...points: [number, number][]) => {
    const box = (await area.boundingBox())!;
    const [first, ...rest] = points.map(([x, y]) => [box.x + x * box.width, box.y + y * box.height] as const);
    await page.mouse.move(...first);
    await page.mouse.down();
    for (const point of rest) await page.mouse.move(...point, { steps: 4 });
    await page.mouse.up();
  };
  const choose = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await drag([0.1, 0.1], [0.3, 0.1]);
  await choose("Arrow");
  await drag([0.1, 0.3], [0.3, 0.2]);
  await choose("Angle");
  await drag([0.5, 0.2], [0.5, 0.6]);
  await drag([0.5, 0.6], [0.7, 0.6]);
  await choose("Circle");
  await drag([0.85, 0.25], [0.9, 0.25]);
  await choose("Rectangle");
  await drag([0.1, 0.5], [0.25, 0.8]);
  await choose("Freehand");
  await drag([0.3, 0.8], [0.4, 0.7], [0.5, 0.8]);
  await choose("Text");
  await page.getByLabel("Text to place").fill("Heels");
  await drag([0.8, 0.8]);
  await choose("Line");
  await drag([0, 0], [1, 1]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(area.getByText("90°")).toBeVisible();
  await expect(page.getByRole("button", { name: "Forward 5 seconds" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Done" })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("drawing-view.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("drawing.png"), fullPage: true });
  await page.getByRole("button", { name: "Done" }).click();
  await expect(video).toHaveAttribute("controls");
  await expect(page.getByRole("img", { name: "Drawing on the clip: Heels" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await page.screenshot({ path: testInfo.outputPath("editing.png") });
  await expect(page.getByRole("button", { name: "Go to note at 0:02.5" })).toBeVisible();
  await page.getByRole("button", { name: "Submit review" }).click();
  const note = page.getByRole("button", { name: "0:02.5", exact: true });
  await expect(note).toBeVisible();
  expect(postedTime).toBe(2.5);
  expect(postedShapes.map((shape) => shape.tool)).toEqual(["line", "arrow", "angle", "circle", "rectangle", "freehand", "text"]);
  const corners = postedShapes[2].points.flat();
  [0.5, 0.2, 0.5, 0.6, 0.7, 0.6].forEach((value, index) => expect(corners[index]).toBeCloseTo(value, 1));
  for (const target of [note, page.getByRole("button", { name: "Go to note at 0:02.5" })]) {
    await video.evaluate((element: HTMLVideoElement) => { element.currentTime = 6; });
    await expect(page.getByRole("img", { name: /Drawing on the clip/ })).toHaveCount(0);
    await expect(page.getByRole("note")).toHaveCount(0);
    await target.click();
    expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeCloseTo(2.5);
    await expect(page.getByRole("img", { name: "Drawing on the clip: Heels" })).toBeVisible();
    await expect(page.getByRole("note")).toHaveText("Keep your heels down.");
    await expect(video).toBeInViewport({ ratio: 0.9 });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("reviewed.png"), fullPage: true });

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  expect(await video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);

  // Many notes scroll in their own list, so the save button stays on screen.
  await page.getByRole("button", { name: "Edit review" }).click();
  for (const time of [1, 3, 4, 5, 6]) {
    await video.evaluate((element: HTMLVideoElement, seconds) => { element.currentTime = seconds; }, time);
    await page.getByRole("button", { name: "Add note" }).click();
    await page.getByLabel("Annotation", { exact: true }).fill(`Note ${time}`);
    await page.getByRole("button", { name: "Done" }).click();
  }
  // Done saved them already.
  await expect(page.getByText("Note saved.")).toBeVisible();
  expect(savedNotes).toEqual(["Keep your heels down.", "Note 1", "Note 3", "Note 4", "Note 5", "Note 6"]);
  const list = page.getByRole("list", { name: "Annotations" });
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  for (const height of testInfo.project.name === "desktop" ? [900, 650] : [839]) {
    await page.setViewportSize({ width: page.viewportSize()!.width, height });
    await page.getByRole("heading", { name: "Review", exact: true }).evaluate((element) => window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY - 141));
    await expect(page.getByRole("button", { name: "Save changes" })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath(`many-notes-${height}.png`) });
  }
  expect(pageErrors).toEqual([]);
});