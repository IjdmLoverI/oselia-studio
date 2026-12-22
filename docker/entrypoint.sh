#!/bin/sh
# Container start: apply migrations, load the demo content (only when missing), then serve.
set -eu
npm run migrate
npm run seed

# A demo must not keep visitors' data: leads, bookings and chats older than
# DEMO_RETENTION_HOURS are deleted every hour. Set it to 0 to keep everything.
if [ "${DEMO_RETENTION_HOURS:-24}" != "0" ]; then
  (
    while true; do
      sleep 3600
      npm run purge-demo || echo "purge failed, will retry in an hour"
    done
  ) &
fi

exec npm run start -- --port "${PORT:-3000}" --hostname "${HOSTNAME:-0.0.0.0}"
