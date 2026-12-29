#!/bin/sh
# One backup a day at 03:00 UTC, retried every hour until it succeeds.
# While /tmp/backup.failed exists, the container is reported as unhealthy.
while true; do
	sleep $((86400 - ($(date +%s) - 10800) % 86400))
	until backup.sh; do
		echo "backup FAILED, retrying in one hour" >&2
		touch /tmp/backup.failed
		sleep 3600
	done
	rm -f /tmp/backup.failed
done
