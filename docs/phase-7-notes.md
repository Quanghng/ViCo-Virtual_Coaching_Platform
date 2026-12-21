# Phase 7 — CloudFront delivery

## Changed
- `backend/app/core/cdn.py`: canned-policy signed URLs (one object, short expiry) when the three `CLOUDFRONT_*`
  settings are set. `S3StorageClient.create_presigned_get` uses it; unset keeps S3/MinIO presigned GETs.
  A partial or unreadable configuration stops the backend at startup.
- Segment ticket flow, routers and frontend are unchanged.
- `docs/aws/cloudfront-distribution.md`, `docs/aws/s3-bucket-policy-cloudfront.json`, env examples.

## Verified
- Backend `pytest -q`: 111 passed, 30 skipped, 1 warning in 4.49s. `ruff check .` clean.
- Frontend: `npm test` 58 passed; `npm run test:e2e` 6 passed.
- With `VICO_TEST_DATABASE=acp_test_db` (2026-12-21): 135 passed, 6 skipped (the opt-in live tests, run in 7b).

## Checkpoint 7 — you, in the AWS console (≈ 20 min)
1. `openssl genrsa -out cf_private.pem 2048`, then `openssl rsa -pubout -in cf_private.pem -out cf_public.pem`.
   Upload the **public** key to CloudFront and add it to a new key group.
2. Create a distribution with the S3 bucket as origin, using `docs/aws/cloudfront-distribution.md`.
3. Replace the bucket policy with `docs/aws/s3-bucket-policy-cloudfront.json`, filled in.
4. Put `CLOUDFRONT_DOMAIN` (host only, no `https://`), `CLOUDFRONT_KEY_PAIR_ID` (the public key ID) and
   `CLOUDFRONT_PRIVATE_KEY` (absolute path of `cf_private.pem`) in `.env.s3.local`. PLAN.md says `.env`, but that
   would send local MinIO playback to CloudFront. Keep the key outside git (`*.pem` is ignored).

## Phase 7b — verified on real CloudFront (2026-12-21)
- Read-only AWS checks: key group required, HTTPS only, no extra behaviours, OAC signs always, bucket policy allows
  only this distribution on `derived/*`, Block Public Access on.
- Live e2e 5 passed (worker=3), storage privacy 1 passed. Playlist, segment (after the API's 307) and thumbnail came
  from the CloudFront host with 200 and `Access-Control-Allow-Origin: *`.
- 403 for: unsigned URL, expired URL, a signature reused on another object, a signed `media/` URL, a direct S3 GET.
- Browser playback and seeking confirmed by the user. `.env` never left MinIO.
- Afterwards the tunnel and SNS subscription were removed and the `vico-test` access key was deactivated. To test on
  AWS again: reactivate the key, open a tunnel, and subscribe its webhook URL to the topic.
