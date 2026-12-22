#!/bin/sh
# Runs inside the Docker build: starts a temporary Postgres, loads the demo content and builds.
set -eu
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | head -n 1)"
PGDATA=/tmp/build-pg
"$PGBIN/initdb" -D "$PGDATA" -U oselia --auth=trust >/dev/null
"$PGBIN/pg_ctl" -D "$PGDATA" -o "-c listen_addresses=127.0.0.1 -c fsync=off -c unix_socket_directories=/tmp" -w -l /tmp/build-pg.log start || { cat /tmp/build-pg.log; exit 1; }
trap '"$PGBIN/pg_ctl" -D "$PGDATA" -m fast stop >/dev/null 2>&1 || true' EXIT
"$PGBIN/createdb" -h 127.0.0.1 -U oselia oselia

export DATABASE_URL=postgres://oselia@127.0.0.1:5432/oselia
export PAYLOAD_SECRET=build-time-secret-only-not-used-at-runtime-0123456789
npm run migrate
npm run seed
npm run build
rm -rf /app/media/*
