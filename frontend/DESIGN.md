# ViCo design guide: "Timeline"

Chosen 2026-12-29 (direction C in `docs/phase-D1-notes.md`). Values live in `app/globals.css`; this page says how to use them.

## Who and what
People film themselves doing something and ask a coach for feedback. Badminton comes first, then gym, other sports, maybe yoga or cooking. The one thing every clip shares is **time**, so time is the visual motif: the ruler under the video, and notes tied to a moment.

- **Mood:** premium and minimal, with some athletic energy. The energy comes from wide bold headings, court green and shuttlecock yellow, not decoration.
- **Neutral:** colours and pictures come from badminton, the first category (decided 2026-12-30). Layout, icons and wording belong to no category. Say "clip", "note", "review"; never "set", "rep" or "rally". Sample content uses badminton.
- **Later:** another category may change the accent colour, pictures and example text. Layout and components stay the same.

## Colour
Use the Tailwind names (`bg-panel`, `text-muted`), never a hex value or a `gray-*` class.

| Token | Use |
|---|---|
| `background`, `foreground` | Page and text |
| `muted` | Secondary text |
| `panel` | Cards, received messages, hover |
| `line`, `control` | Dividers; borders of anything you can operate (3:1 contrast) |
| `accent`, `accent-hover`, `on-accent` | Primary action, current place, timeline marker |
| `selected` | Selected note, own messages |
| `danger` | Errors and failures only |
| `mark`, `mark-edge` | Yellow with a dark edge, the same in both themes: drawings and the play button on a clip, `highlight` buttons on a `banner` |
| `banner` | Large areas of court green with white text, the same in both themes |

- Both themes follow the system setting. **Light is the main theme**: landing page and screenshots use it.
- Working screens stay white and calm. `banner` areas are for the landing page, sign-in, the top of a profile and empty screens.
- Never signal with colour alone: a status has an icon and a label.

## Type
Archivo for everything. `h1` and `h2` are styled globally (bold, 125% width), so they need no classes. The landing headline alone uses `text-display` with `font-black`. Body is 16px, secondary text 14px, nothing below 12px. Sentence case.

## Shape and space
- Radius: 8px (`rounded-lg`) for controls, 12px (`rounded-xl`) for cards and video. No shadows or gradients.
- Use a card only for something that stands apart. Otherwise separate with space or a `line`.
- Page gutter 16px on phones, 32px from `sm`. Tailwind's spacing scale, no custom values.

## Components (`components/`)
- `Button`: one `primary` per form or view, `highlight` in its place on a `banner`, `secondary` for the rest, `icon` with an `aria-label`. At least 44px high.
- `StatusBadge`: every submission status.
- `VerifiedBadge`: icon and the word "Verified", next to the name of a coach an admin has verified. Inside a native `<select>` it is plain text ("Tia - Verified - Squats"), with the real badge under the field once chosen. Unverified coaches get no mark; only the coach's own Account page says "Not verified".
- `Message`: `error` is announced to screen readers; `empty` says what is missing and, where possible, what to do.
- `SiteNav`: links per role.
- `Notifications`: the bell, its list and the toast. Each entry names its submission on its own line. An unread entry has a dot, bold text and a `selected` icon circle. One toast at a time, under the bell and clear of the chat button, for six seconds, held while pointed at or focused; never for the submission that is already open. New kinds go in its `kinds` map: one Lucide icon and one short sentence with the person's name.
- `PersonLink`: a person's name, leading to their profile. Use it wherever a name is shown, except inside another link.
- `Avatar`: a photo over the initials, always next to the name.
- `HelpfulButton`: the vote on a clip or a comment; filled and `accent` when you voted.
- `Comments` (clip page): newest first, one level of replies. Only coaches and admins get a role label.
- `ClipList` (feed and profiles): one page of clips to play and, for coaches, to pick.
- `BeforeAfter` (member profiles): two pinned clips side by side, stacked on a phone. Choosing them happens on the clip list, with a bar that stays in sight.
- `ThanksSection` (coach profiles): short public thank-yous, the viewer's own first.
- `ReviewText`: a review to read, on the submission page and on the clip's page when it is shared.
- `Pager`: previous and next page of a list.
- `Timeline` (submission page): a marker per note under the video. Overlapping labels move down a row. The note being played is `accent` on the ruler and `selected` in the list.
- `ClipDrawing` (submission page): the text (three lines at most) and drawing of the current note, over the video for two seconds of playback or while paused there. The text is hidden while that note is being edited. `DrawingBoard` is its editor; the tools sit under the video and replace its controls. Going to a note pauses the clip.
- `ChatPanel` (submission page): a round button in the bottom right corner opens the chat in a window over the page. On wide screens the window covers the review, never the clip. A dot marks messages not seen in this browser.
- Notes are written right under the video (`NoteEditor`), opened by "Add note" and "Draw" next to the speed menu, so the clip stays in sight on a phone.
- Times read `0:02.5`, always through `formatTime`.
- `field` and `card` are CSS utilities for native inputs and boxes. `banner` is a large court green area with a light focus ring, `ruler` the decorative time ruler, and `buttonClass` styles a link as a button.
- `ExampleClip` (landing page): a drawn figure stands in for a clip until there is real footage. It moves only when someone plays or drags it.

Add a shared component only when a second screen needs it.

## Words and motion
- **Members and coaches are equals.** Members want feedback, coaches give it. Nobody is ranked above anyone.
- At sign-up the choice is "I want feedback" (`MEMBER`) or "I give feedback" (`COACH`). The field's accessible name stays "Role".
- Between people, use names, not roles: "Feedback from Tia", "From Cleo". Show "Member", "Coach" or "Admin" (`roleLabels`) only where a label is needed, such as a form field or the user table. Never show the raw value.
- Avoid "student", "lesson", "learn" and "correction". Never call a person a "client".
- Say what happens: "Submit review", not "OK". Errors say what went wrong and what to do.
- Motion only answers an action (marker moves, colour changes) or marks an arrival (a toast slides in once). Reduced motion is respected globally.
