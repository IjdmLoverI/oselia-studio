# Demo hosting

How to run the Docker demo for visitors on a small server. The Vercel setup is in
[deployment.md](deployment.md).

## What to run

```bash
docker compose up -d --build
```

This starts Postgres and the site (port 3000, bound to `127.0.0.1`). Put a reverse proxy with
HTTPS in front of it. `/healthz` returns `200` when the site can reach the database.

## Memory and disk

The site container is capped at 1 GB in `docker-compose.yml`. Measured on a GitHub runner with the
demo content loaded and no traffic: the site used about 190 MB and Postgres about 46 MB. The
image is 1.7 GB on disk. The build needs about 2.5 GB of free memory. Uploaded images live in
the `media` volume, the database in `pgdata`.

## Settings

Set these in a `.env` file next to `docker-compose.yml`.

| Variable                                 | Default               | Notes                                                                              |
| ---------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL`                   | localhost             | Public address, `https://your.host`. Used by the build, so rebuild after a change. |
| `PAYLOAD_SECRET`                         | demo value            | **Change it.** 32+ characters.                                                     |
| `SEED_ADMIN_EMAIL`                       | `demo@oselia.example` | Admin created on first start.                                                      |
| `SEED_ADMIN_PASSWORD`                    | `oselia-demo-2026`    | **Change it.** It is used only when the admin account does not exist yet.          |
| `DEMO_RETENTION_HOURS`                   | `24`                  | Leads, bookings and chats older than this are deleted hourly. `0` keeps them.      |
| `TRUSTED_PROXIES`                        | `1`                   | Proxies in front of the site that append to `X-Forwarded-For`.                     |
| `APP_PORT`, `DB_PORT`                    | `3000`, `5434`        | Host ports.                                                                        |
| `GROQ_API_KEY`                           | empty                 | Without it the assistant says it is offline. No model calls, no cost.              |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | empty                 | Without them leads are only saved in the admin.                                    |

With a public `NEXT_PUBLIC_SITE_URL` the site refuses to start while the secret or the admin
password still has its demo value. If the demo already ran on this machine, its database has an
admin with the demo password: change that password in the admin, or remove the volumes with
`docker compose down -v` first.

## Limits for strangers

- The lead form has a honeypot, a time trap and a per-IP limit.
- The assistant has per-visitor and daily limits and cuts messages at 600 characters.
- Public visitors cannot write to the CMS; only the admin account can.
