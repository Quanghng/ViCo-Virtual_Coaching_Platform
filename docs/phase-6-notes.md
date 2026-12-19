# Phase 6a — Storage lifecycle, S3 config and SNS signatures (2026-12-10)

## What changed
- `backend/app/core/sns.py`: SNS SignatureVersion 2 (SHA256) verification. Cert URL must fully match
  `https://sns.<region>.amazonaws.com[.cn]/….pem` (https, no userinfo, port 443); cert cached in memory.
- `webhooks.py`: `x-amz-sns-message-type` header selects SNS mode (signature + `SNS_TOPIC_ARN` check, inner
  `Message` fed to the existing S3 parsing; `SubscriptionConfirmation` confirmed only for that topic). Without the
  header the MinIO shared-token path is unchanged. SNS mode never accepts the token.
- `SNS_TOPIC_ARN` setting + `.env.example`; `cryptography==51.0.1` in requirements; `.env.production.example`.
- Lifecycle: `minio_init` applies `expire media/ objects tagged vico-orphan=true after 1 day`; `docs/aws/s3-lifecycle.json`
  adds the same rule plus AbortIncompleteMultipartUpload (1 day). `derived/` is never matched.
- `docs/aws/`: bucket policy, CORS, SNS topic policy, IAM policy (placeholders in `<>`).

## Deviation (decide in review)
An age-based expiry on `media/` would delete live sources (the worker keeps `source.<ext>`), and a presigned PUT that
never finishes leaves no object. So the expiry only matches objects tagged `vico-orphan=true`. Nothing sets that tag
yet (it needs a signed `x-amz-tagging` header on upload plus a retag on confirm), so that rule is inert for now.

## Verified
- Backend 128 passed, 6 skipped (opt-in); ruff clean. 13 new SNS tests (valid, tampered, wrong topic, 5 foreign
  cert hosts, missing signature, v1 signature, confirmation, empty topic, token-in-SNS-mode).
- `mc ilm rule ls local/acp-media` shows the media/ rule. Real AWS not touched (that is 6b).

## Phase 6b — verified on real S3 + SNS (2026-12-19)
- Read-only AWS checks: public access block, CORS, lifecycle, notification, topic `SignatureVersion` 2, subscription confirmed.
- Live e2e 5 passed (worker=3), storage privacy 1 passed (anonymous 403, expired URL 403). First run failed only in
  cleanup: the test-only `derived/*` delete permission was missing.
- Signed GET with `Origin: null` allowed; PUT preflight allowed for localhost:3000, 403 for another origin.
- Browser playback and seeking confirmed by the user. `.env` never left MinIO.
- Open: nothing sets the `vico-orphan` tag, so orphaned uploads are not expired.

## Fixed before 6b
- AWS names the event `ObjectCreated:Put`; only MinIO adds `s3:`. The webhook ignored the AWS form; it now takes both.
- `docker-compose.s3.yaml` points the worker at S3 (the base file hard-codes MinIO).
- `s3-cors.json`: GET/HEAD from any origin, because segment requests redirected API -> S3 carry `Origin: null`.
  The signed URL is still the access control. PUT stays limited to the frontend origin.
- S3 settings live in `.env.s3.local` (gitignored) and override `.env`, so `.env` stays on MinIO.

## Checkpoint 6 — you, in the AWS console (≈ 30 min), then run the Phase 6b goal line
1. Create a dedicated **test** bucket in your region, Block Public Access fully on. Apply `docs/aws/bucket-policy.json`,
   `s3-cors.json` (frontend origin `http://localhost:3000`) and `s3-lifecycle.json`. The console's CORS editor wants
   only the `[...]` array inside `CORSRules`; the CLI takes the whole file.
2. Create an IAM user with `docs/aws/iam-policy.json`. For this test bucket only, also allow the live tests to clean up:
   `{"Effect": "Allow", "Action": ["s3:DeleteObject"], "Resource": "arn:aws:s3:::<bucket-name>/derived/*"}`.
   Copy `.env.production.example` to `.env.s3.local` and fill in the keys, bucket and region.
3. Create a **standard** SNS topic with `docs/aws/sns-topic-policy.json` and set its attribute `SignatureVersion` to `2`
   (the default is 1, which the backend rejects). Set `SNS_TOPIC_ARN` in `.env.s3.local`.
4. Expose the local backend: `cloudflared tunnel --url http://localhost:8000`. This publishes the whole dev API; close it
   after the tests.
5. With `docker compose up -d` running, start the backend from `backend/`:
   `.venv\Scripts\python.exe -m uvicorn app.main:app --env-file ../.env.s3.local`. Then add an HTTPS subscription to
   `https://<tunnel>/api/v1/webhooks/storage` (raw message delivery off); it should become **Confirmed**.
6. Add a bucket event notification: `s3:ObjectCreated:*`, prefix `media/`, to that topic.
