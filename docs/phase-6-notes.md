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

## Checkpoint 6 — you, in the AWS console (≈ 30 min), then run the Phase 6b goal line
1. Create the S3 bucket in your region, Block Public Access fully on. Apply `docs/aws/bucket-policy.json`,
   `docs/aws/s3-cors.json` (set your frontend origin) and `docs/aws/s3-lifecycle.json`.
2. Create an IAM user/role with `docs/aws/iam-policy.json`. Put its keys and the bucket name in `.env`
   following `.env.production.example`.
3. Expose the local backend over public HTTPS, e.g. `cloudflared tunnel --url http://localhost:8000`.
4. Create an SNS topic with `docs/aws/sns-topic-policy.json` and set its attribute `SignatureVersion` to `2`
   (the default is 1, which the backend rejects). Set `SNS_TOPIC_ARN` in `.env`. Add an HTTPS subscription to
   `https://<tunnel>/api/v1/webhooks/storage`; with the backend running it should become **Confirmed**.
5. Add a bucket event notification: `s3:ObjectCreated:*`, prefix `media/`, to that topic.
