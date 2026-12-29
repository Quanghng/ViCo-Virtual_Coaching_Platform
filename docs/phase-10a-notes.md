# Phase 10a — Production deployment (code)

## Changed
- `docker-compose.prod.yaml`, `Caddyfile`, `backend/Dockerfile`, `frontend/Dockerfile`: one server, one domain, non-root
  app containers. Caddy has a fixed address for `TRUSTED_PROXY_IPS`; tickets are redacted from its log.
- Frontend image uses Next's `standalone` output. The earlier `npm prune` version of the build hung for over 10 minutes.
- `backup/`: dump at 03:00 UTC to `backups/` in the media bucket, retried hourly, unhealthy while failing. Restores go
  into a new database and never overwrite. Its own IAM user (`docs/aws/iam-policy-backup.json`) cannot delete backups or
  read media, and the API and worker keys cannot read backups. The lifecycle rule expires them after 30 days.
- `docs/deploy.md`. Dependency updates in both lock files; Next 16.5.3 regenerated `frontend/AGENTS.md`.

## Verified locally (2026-12-29), from a clean copy of the files, with a throwaway MinIO as S3
- Through Caddy (HTTPS): `/health/ready` 200 `{"status":"ok"}`; `event: message_created` in 0.13 s; upload to `READY`;
  sign-up, admin promotion, trainer approval, chat. HTTP redirects. A spoofed `X-Forwarded-For` was ignored.
- Published ports: `{'caddy': ['80', '443', '443']}`.
- `backup uploaded: vico-20261229T111416Z.dump`, `restored vico-20261229T111416Z.dump into vico_check`: full dumps identical.
  The database swap and a migration downgrade/upgrade from `deploy.md` were run too. A failed dump uploads nothing.
- Backend 187 passed, 6 skipped (opt-in live tests); worker 13; frontend 67; ruff, lint, `tsc` clean; Playwright 6 passed
  (first tries failed: missing Chromium, then 5 s timeouts while the production stack was also running).

## Not verified (needs the real server, Phase 10b)
- Let's Encrypt certificate, start after a reboot, real visitor IPs (Docker Desktop hides them), AWS policies on real S3.
- No AAAA record: on this IPv4-only Docker network, IPv6 visitors would share one sign-in limit.

## Checkpoint 10 — you (about 1 h)
1. Get a domain and a Linux server with Docker (2 vCPU, 4 GB RAM), and point the domain at it.
2. Create the production bucket, SNS topic, CloudFront distribution and both IAM users (`docs/deploy.md`, First deploy 1).
3. Fill in `.env.production` on the server with new secrets.
4. Do the first deploy, then subscribe the webhook URL to the SNS topic.
