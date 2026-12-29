# Same major version as the postgres service: pg_dump refuses to dump a newer server.
FROM postgres:15-alpine

RUN apk add --no-cache aws-cli

COPY --chmod=755 backup.sh restore.sh nightly.sh /usr/local/bin/

USER postgres

CMD ["nightly.sh"]
