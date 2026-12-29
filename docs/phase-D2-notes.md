# Phase D2: Core journey (done 2026-12-29)

## What changed
- **Review workspace** (`SubmissionDetail`): video in the middle, review left and chat right from 1280px; review and chat side by side under the video from 768px; one column on a phone. The page and the navigation are now up to 1536px wide.
- **Timeline** (`Timeline.tsx`): ruler with a marker per note. Notes at the same tenth of a second share one marker. A label that would overlap moves down a row. While a coach writes, it shows the draft's notes.
- **Speed**: a menu under the timeline, 0.25x to 2x, in sync with the browser's own speed menu. It returns to normal on each page load.
- **Times** (`clipTime.ts`): shown as `0:02.5`. "Use current time" fills a new or existing annotation from the player; a note or marker seeks the video and scrolls it into view. Fields accept `0:02.5`, `2.5` and `2,5`; the API still receives seconds.
- Submitting a review is refused while an annotation has been typed but not added, because that text used to be lost.
- **List**: status and date per row, form beside it on desktop and below it on a phone, with a "New submission" button that jumps to the form. Page buttons are hidden when there is only one page.
- **Upload**: one click-or-drop area made from the native file input, plain wording, steps while the clip is prepared, and the failure reason when it arrives live.
- Empty states say what to do next. Failed review and chat loads have "Try again".
- Removed from the detail page: file name, file type, size and "Last updated".

`backend/`, `worker/` and `frontend/lib/` are unchanged.

## Edited test selectors
In `ReviewPanel.test.tsx`: "Time (seconds)" is now "Time", "Time of annotation 1 (seconds)" is now "Time of annotation 1", and the expected text "2.5s" is now "0:02.5". `tests/setup.ts` gained a `ResizeObserver` stub, and `MediaUploader.test.tsx` can now set the media status. No assertion was dropped.

## Known limits
- Times are kept to a tenth of a second. Editing an older review with finer times rounds them.
- The failure reason only shows if the page was open during processing: the submission API does not return it.
- An interrupted upload still needs a new submission (Phase 12).
- Not checked on a real phone or against the live backend.
