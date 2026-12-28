#!/bin/sh
# Container start: apply migrations, load the demo content (only when missing), then serve.
set -eu

# The demo secret and password are published in this repository.
case "${NEXT_PUBLIC_SITE_URL:-http://localhost:3000}" in
  http://localhost | http://localhost[:/]* | http://127.0.0.1 | http://127.0.0.1[:/]*) ;;
  *)
    if [ "${PAYLOAD_SECRET:-}" = demo-only-secret-change-me-before-public-hosting ] ||
      [ "${SEED_ADMIN_PASSWORD:-}" = oselia-demo-2026 ]; then
      echo "Refusing to start $NEXT_PUBLIC_SITE_URL with the published demo values." >&2
      echo "Set your own PAYLOAD_SECRET and SEED_ADMIN_PASSWORD, see docs/demo-hosting.md." >&2
      exit 1
    fi
    ;;
esac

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
