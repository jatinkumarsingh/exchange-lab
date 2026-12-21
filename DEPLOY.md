# Deploying Exchange-Lab

The recommended production setup is a **single Linux VM** running the existing Docker Compose stack with **Caddy** as the public reverse proxy. Caddy terminates TLS (Let's Encrypt, auto-renewed), proxies WebSocket upgrades, and mirrors the Nginx routing in `nginx-sites.conf`.

## Why a VM instead of Vercel or Render?

| Platform | Verdict |
| --- | --- |
| **Vercel** | Not suitable for the full stack. `packages/web` (Next.js) fits, but the Express API, WebSocket server, in-memory matching engine, and ledger worker are long-running stateful processes. Vercel Functions can't host those, and the app still needs Redis + PostgreSQL/TimescaleDB. |
| **Render** | Possible, but needs 5 separate services (web, api, ws, engine, ledger worker) + Render Postgres + Render Key Value. Background workers have no free tier, free web services spin down and would reset the in-memory order book, and Render's managed Postgres only offers Apache-licensed TimescaleDB features while the migrations use continuous aggregates (a community feature). Realistic cost: roughly $40–50+/month. |
| **Single VM + Docker Compose + Caddy** | Cheapest (~$5–10/month), closest to the repo's existing setup, and keeps all services on one private Docker network. This is what this guide sets up. |

## What you need

- An Ubuntu 22.04 or 24.04 VM (Hetzner CX22, DigitalOcean droplet, etc.) with ports **22, 80, 443** reachable.
- A domain name with a DNS **A** record pointing at the VM's public IP (add an **AAAA** record too if the VM has IPv6).
- ~2 GB RAM recommended for building the images (4 GB is comfortable).

## 1. Bootstrap the server

SSH into the VM and install Docker:

```bash
git clone https://github.com/jatinkumarsingh/exchange-lab.git
cd exchange-lab
sudo ./deploy/bootstrap.sh
```

Log out and back in if the script added you to the `docker` group.

## 2. Configure `.env`

```bash
cp .env.example .env
```

Edit `.env`. Keep the internal Docker hostnames (`postgres`, `redis`), and set your real domain and URLs. Replace `example.com` with your domain:

```env
# Database
POSTGRES_USER=postgres
POSTGRES_PASSWORD=<strong-random-password>
POSTGRES_DB=exchange_lab
DATABASE_URL=postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema=public

# Redis
REDIS_URL=redis://redis:6379

# internal container ports
PORT_WEB=3000
PORT_API=3001
PORT_WS=3002

# Public site
DOMAIN=example.com
NEXT_PUBLIC_BASE_URL=https://example.com
NEXT_PUBLIC_REST_API_URL=https://example.com/api/v1
NEXT_PUBLIC_WS_BASE_URL=wss://example.com/ws
NEXT_PUBLIC_BACKEND=/api/
NEXTAUTH_URL=https://example.com

# Secrets — generate with: openssl rand -base64 32
JWT_SECRET=<random-secret>
NEXTAUTH_SECRET=<random-secret>
GITHUB_ID=<optional>
GITHUB_SECRET=<optional>
MAILTRAP_TOKEN=<optional>
RESEND_API_KEY=<optional>
```

> `NEXT_PUBLIC_*` values are baked into the Next.js bundle **at build time**. After changing any of them, rebuild the `web` image (step 3 command rerun with `--build`).

If you use GitHub login, set the OAuth app callback URL to `https://example.com/api/auth/callback/github`. If you use password-reset / verification emails, set the Resend/Mailtrap keys.

## 3. Build and start

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

This starts:

- `postgres` (TimescaleDB), `redis`
- `api`, `engine`, `ledger`, `ws`, `web`
- `caddy` on ports 80/443 (the only public service)

On first start, `caddy` requests a TLS certificate for `DOMAIN` over HTTP-01, so DNS must already point to this VM.

## 4. Verify

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml ps
docker compose -f docker-compose.yml -f docker-compose.prod.yml logs -f caddy
```

Open `https://example.com` and check:

- page loads over HTTPS with a valid certificate
- `/api/v1/tickers` returns JSON
- the trade terminal updates live (WebSocket through `/ws`)

The API and WS containers bind only to `127.0.0.1` on the host (3001/3002/3000) and Caddy reaches them over the private `xchg` Docker network.

## Updating the deployment

```bash
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

## Backups

The database lives in the `pg_data` Docker volume. Dump it with:

```bash
docker exec xchg-postgres pg_dump -U "${POSTGRES_USER:-postgres}" "${POSTGRES_DB:-exchange_lab}" > backup-$(date +%F).sql
```

## Troubleshooting

- **Caddy can't get a certificate** — DNS not propagated yet or port 80 blocked. Check `docker compose logs caddy` and `dig +short example.com`.
- **Website works but live data doesn't** — make sure `NEXT_PUBLIC_WS_BASE_URL` is `wss://<domain>/ws` and rebuild `web`; then check `docker compose logs ws`.
- **Wrong API URLs baked into the frontend** — `NEXT_PUBLIC_*` changes require a rebuild: rerun step 3.
- **`"next start" does not work with "output: standalone"` warning in web logs** — harmless in Next.js 16; the web container still serves normally.
- **Local development** — use the base compose file only: `docker compose up -d` and `docker compose build` (no Caddy), or follow the Getting Started section in the README.
