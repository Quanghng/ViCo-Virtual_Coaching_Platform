# Phase 8 — Trainer discovery and readable names

## Changed
- Migration `c5a8d2f4b6e1`: `trainer_profiles.is_approved` (default false). It gives every existing trainer an
  approved profile row. New trainers have no row until their first edit or approval, which means unapproved.
- `GET /trainers`, `GET`/`PUT /trainers/me`, `POST /trainers/{id}/approve` (admin). Creating a submission for an
  unapproved trainer returns 422. `SubmissionRead` carries `client_name` and `trainer_name`.
- `full_name` is required at sign-up (1-255 characters, trimmed).
- Frontend: trainer picker, names on submission pages, trainer profile form on Account, Approve button on `/admin`.
  The Account page no longer shows the user ID, because nobody has to copy it now.
- The e2e fixture approves its trainer through the service, since admins cannot be registered.

## Verified (2026-12-22, no retries used)
- Backend with `VICO_TEST_DATABASE=acp_test_db`: 150 passed, 6 skipped (the opt-in live tests). `ruff` clean.
  `alembic check` finds no drift between models and migrations.
- Frontend: `npm test` 62 passed, lint and `tsc` clean, Playwright 6 passed (desktop and mobile, through the picker).
- Live e2e: 4 passed against an API on `acp_test_db`. `test_concurrent_uploads_spread_across_workers` was not run
  (it needs `--scale worker=3`; the worker is unchanged).
- Unmocked browser run on `acp_test_db`: sign-up, profile edit, approval, submission, names on both sides.
- `acp_db`: migration applied, row counts unchanged, all 6 trainers approved.

## Open
- Approval cannot be revoked in the UI. Setting `users.is_active` to false in SQL hides a trainer, but also blocks sign-in.
- `/admin` lists the oldest users first, so new trainers waiting for approval are on the last page past 50 users.
- Clients cannot edit their name. Accounts without one show as "Unnamed client" (3 in the dev database).
- Downgrading drops the approval state; upgrading again approves every trainer.
