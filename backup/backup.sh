#!/bin/sh
# Dump the database to s3://$BUCKET/backups/. The bucket's lifecycle rule deletes dumps after 30 days.
set -eu

name="vico-$(date -u +%Y%m%dT%H%M%SZ).dump"
file="/tmp/$name"
trap 'rm -f "$file"' EXIT

# Through a file, not a pipe: a dump that fails halfway must not be uploaded as if it were complete.
pg_dump --format=custom --file="$file"
aws s3 cp --only-show-errors "$file" "s3://$BUCKET/backups/$name"
echo "backup uploaded: $name"
