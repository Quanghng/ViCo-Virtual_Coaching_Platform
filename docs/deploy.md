# Production deployment

One Linux server runs `docker-compose.prod.yaml`: Caddy (HTTPS), frontend, API, worker, PostgreSQL, Redis, RabbitMQ and
a nightly backup. S3, SNS and CloudFront run on AWS. Only Caddy publishes ports (80 and 443).

The commands assume `POSTGRES_USER=vico` and `POSTGRES_DB=vico`. Run them from the repository folder on the server, after setting this once per shell:

```bash
alias dc='docker compose --env-file .env.production -f docker-compose.prod.yaml'
```

## Before every deploy: AWS policies

**`git pull` does not update AWS.** The files in `docs/aws/` are copies to apply by hand. If you forget one, the site
starts normally and only the feature that needs it fails.

1. On the server, before `git pull`, list what changed since the deployed version:

   ```bash
   git fetch
   git diff HEAD origin/main -- docs/aws
   ```

2. No output: nothing to do. Otherwise replace every `<...>` in each changed file and apply it, **before** starting the new version:

   | File in `docs/aws/` | Where to apply it in the AWS console |
   |---|---|
   | `iam-policy.json` | IAM → the app user (API and worker) → Permissions |
   | `iam-policy-backup.json` | IAM → the backup user → Permissions |
   | `s3-bucket-policy-cloudfront.json` | S3 → the bucket → Permissions → Bucket policy. `bucket-policy.json` is only for the time before CloudFront exists: applying it later stops playback |
   | `s3-cors.json` | S3 → the bucket → Permissions → CORS. The console takes only the list inside `CORSRules` |
   | `s3-lifecycle.json` | S3 → the bucket → Management → Lifecycle rules |
   | `sns-topic-policy.json` | SNS → the topic → Access policy |
   | `cloudfront-distribution.md` | CloudFront → the distribution (settings, not a policy) |

   If a change takes a permission away, apply it after the new version runs, because the old one may still need it.

3. After the deploy, check on the site: upload a clip, play it, set a profile photo, then delete that clip.

Changes that AWS resources created from older files still need (a first deploy with today's files has them all):

| Change | File | Without it |
|---|---|---|
| `s3:DeleteObject` on `derived/*` | `iam-policy.json` | Members cannot delete a submission whose clip was processed |
| Read, write and delete on `avatars/*` | `iam-policy.json` | Profile photos cannot be saved or removed |
| CloudFront may read `avatars/*` | `s3-bucket-policy-cloudfront.json` | Profile photos do not load |

When you change a file in `docs/aws/`, add a line here.

## First deploy

### 1. AWS

Use a new bucket and new IAM users, not the ones from testing. Replace every `<...>` in the files of `docs/aws/`.

1. Private bucket with Block Public Access fully on. Apply `bucket-policy.json`, `s3-cors.json` and `s3-lifecycle.json`
   (which also deletes database backups after 30 days).
2. App IAM user with `iam-policy.json`. Backup IAM user with `iam-policy-backup.json`. Keep them separate: the worker
   opens files from strangers, and its keys must not read database backups.
3. Standard SNS topic with `sns-topic-policy.json` and the attribute `SignatureVersion` set to `2`.
4. Bucket event notification: `s3:ObjectCreated:*`, prefix `media/`, to that topic.
5. CloudFront: `cloudfront-distribution.md`, then replace the bucket policy with `s3-bucket-policy-cloudfront.json`.

### 2. Server

1. Point the domain's A record at the server; Caddy needs it to get a certificate. Do not add an AAAA record: Docker
   hides the address of IPv6 visitors here, so they would all share one sign-in limit.
2. Install Docker Engine with the Compose plugin, and enable it at boot: `sudo systemctl enable --now docker`.
3. Open ports 22, 80 and 443 only.
4. Clone the repository, then:

```bash
cp .env.production.example .env.production
chmod 600 .env.production      # fill it in: new secrets, not the local ones
dc config --quiet              # reports missing settings
dc up -d --build
dc ps                          # api, worker and the databases must become healthy
curl -i https://<your-domain>/health/ready
```

### 3. After the first start

1. Subscribe `https://<your-domain>/api/v1/webhooks/storage` to the SNS topic (HTTPS, raw message delivery off).
   It must become **Confirmed**.
2. Sign up on the site, then make yourself an administrator:

```bash
dc exec postgres psql -U vico -d vico -c "UPDATE users SET role = 'ADMIN' WHERE email = '<your-email>'"
```

3. Check that the API sees real visitor addresses. After your sign-in this must print your own public IP, not `10.200.0.x`:

```bash
dc exec redis sh -c 'redis-cli -a "$0" --scan --pattern "ratelimit:login-ip:*"' "$(grep ^REDIS_PASSWORD= .env.production | cut -d= -f2-)"
```

4. Make a first backup and check that it is listed:

```bash
dc exec backup backup.sh
dc exec backup restore.sh
```

## Update

First do "Before every deploy: AWS policies" above.

```bash
git rev-parse HEAD             # note it: this is the version to roll back to
dc exec backup backup.sh
git pull
dc up -d --build
dc ps
```

Migrations run once, before the new API starts. If they fail, the API does not start: see `dc logs migrate`.
The site is down for a few seconds. The worker may take up to 5.5 minutes to stop, because it finishes its current clip.

After editing only the `Caddyfile`: `dc restart caddy`.

## Rollback

Without a new migration in the bad version:

```bash
git checkout <old-commit>
dc up -d --build
```

With new migrations, undo them first, **while the new code is still checked out** (the old code does not know them). A
downgrade can delete data that only the new version stored, so take a backup first.

```bash
dc exec backup backup.sh
dc stop api
dc run --rm migrate alembic downgrade <old-revision>   # newest revision in the old commit's backend/alembic/versions/
git checkout <old-commit>
dc up -d --build
```

## Backups and restore

The `backup` service writes a dump to `backups/` in the media bucket every night at 03:00 UTC and retries every hour if
that fails. Meanwhile `dc ps` shows it as unhealthy, and `dc logs backup` shows why. Videos are not in the dump; they
stay in S3. `.env.production` is not backed up either: keep a copy in a password manager.

A restore goes into a new database, `vico_restore`, so a bad backup cannot damage the live one:

```bash
dc exec backup restore.sh                 # list
dc exec backup restore.sh latest          # or a file name from the list
```

Then swap the databases:

```bash
dc stop api
dc exec postgres psql -U vico -d postgres \
  -c 'ALTER DATABASE vico RENAME TO vico_old' \
  -c 'ALTER DATABASE vico_restore RENAME TO vico'
dc up -d                                  # also applies any migration newer than the backup
```

Check the site, then remove the old data: `dc exec postgres dropdb -U vico vico_old`.

**On a new server:** do "First deploy" step 2 with the saved `.env.production`, then run the same restore and swap.

## Reading logs

`dc logs -f api worker caddy`. Lines are JSON; an API line and its response share a request ID (`X-Request-ID`).
