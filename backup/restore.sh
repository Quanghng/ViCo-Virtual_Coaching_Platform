#!/bin/sh
# restore.sh                      list the backups
# restore.sh <name|latest> [db]   restore one into a new database (default: vico_restore)
# It never touches the live database; docs/deploy.md shows how to swap the two.
set -eu

if [ $# -eq 0 ]; then
	exec aws s3 ls "s3://$BUCKET/backups/"
fi

name="$1"
target="${2:-vico_restore}"
if [ "$name" = latest ]; then
	name="$(aws s3 ls "s3://$BUCKET/backups/" | awk '{print $4}' | sort | tail -n 1)"
	[ -n "$name" ] || { echo "no backups found" >&2; exit 1; }
fi

file="$(mktemp)"
trap 'rm -f "$file"' EXIT
aws s3 cp --only-show-errors "s3://$BUCKET/backups/$name" "$file"

# Fails if the database already exists, so nothing is ever overwritten.
createdb "$target"
if ! pg_restore --exit-on-error --single-transaction --no-owner --dbname="$target" "$file"; then
	dropdb "$target"
	exit 1
fi
echo "restored $name into $target"
