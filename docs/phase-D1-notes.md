# Phase D1: Design direction and foundations (done 2026-12-29)

## Decision
Canvas (private): https://claude.ai/artifact/F4qoFJTRcsNMpemoiAXXGf
**C, "Stopwatch", renamed "Timeline"**: white with cobalt, wide type, time ruler under the video. Light is the main theme, dark follows the system. A (Track) was dropped because its motif belongs to one sport; B (Evening session) was the neutral alternative.
Categories: badminton first, then gym, other sports, maybe yoga or cooking, so the shared design stays neutral.

## What changed
- `frontend/DESIGN.md`: the design guide. `app/globals.css`: tokens for both themes; the font is now Archivo (it was Arial by mistake).
- `frontend/components/`: `Button`, `StatusBadge`, `Message`, `SiteNav`, plus `field` and `card` utilities. Applied to every screen; layouts are otherwise unchanged until D2 and D3.
- Navigation per role: "Users" for admins only, "Standalone upload" removed, "Sign in" when signed out. All routes still exist.
- `/admin` no longer scrolls sideways on a phone.
- Nothing in `backend/` or `worker/` changed, and only sign-out in `frontend/lib/` (below). No existing test was edited.

## Fixed afterwards, with approval
Sign-out used to look like it did nothing until a reload: `useLogout` called `queryClient.clear()`, which does not notify mounted screens. It now resets the queries, and the sign-in form is emptied after a sign-in. Covered by a test in `ProfileAdmin.test.tsx`. This is the only change in `frontend/lib/`.

## Verified
- Vitest 75 passed (4 new for the navigation, 1 for sign-out), lint, `tsc`, `npm run build` clean.
- Playwright: 3 desktop and 3 mobile tests passed (mocked API and storage).
- Text tokens measure at least 4.5:1 and control borders at least 3:1 in both themes.

## Open
- The native controls, chat bubbles and review form get their final layout in D2.
- Not checked on a real phone or against the live backend.
