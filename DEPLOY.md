# Deploying Exchange-Lab

Two deployment paths are supported:

- **Render (single container, live now):** `https://xchg-exchange-lab.onrender.com` — cheapest/fastest to get online; runs the whole stack in one free web service with a managed Postgres database.
- **Self-managed Linux VM (recommended for production):** Docker Compose stack with TimescaleDB and **Caddy** as the reverse proxy. Full features, persistent local data, no cold starts.

## Platform comparison

| Platform | Verdict |
| --- | --- |
| **Vercel** | Not suitable for the full stack. `packages/web` (Next.js) fits, but the Express API, WebSocket server, in-memory matching engine, and ledger worker are long-running stateful processes. Vercel Functions can't host those, and the app still needs Redis + PostgreSQL/TimescaleDB. |
| **Render (5 separate services)** | Possible, but needs 5 services (web, api, ws, engine, ledger worker) + Render Postgres + Key Value. Background workers have no free tier, so a realistic cost is ~$40–50+/month. |
| **Render (single free container)** | `render/Dockerfile` bundles Redis, Postgres schema sync, API, engine, ledger worker, WS, Next.js and Caddy into one free web service with a free Render Postgres. Great for a portfolio demo; see limitations below. |
| **Single VM + Docker Compose + Caddy** | Cheapest full-featured production setup (~$5–10/month), keeps TimescaleDB continuous aggregates, and all services on one private Docker network. |

---

# Option A — Render (single free web service)

Files used:

- `render/Dockerfile` — builds all workspaces and the runtime image (Node 22 + Redis + Caddy).
- `render/start.sh` — starts Redis, runs `prisma db push` + creates kline views, launches every service and Caddy on `$PORT`.
- `render/Caddyfile` — routes `/api/v1/*` → API, `/ws*` → WebSocket server, everything else → Next.js.
- `packages/db/render-init.mjs` — creates plain Postgres views (`klines_1m`, `klines_1h`, `klines_1d`, `klines_1w`) because Render Postgres does not include TimescaleDB continuous aggregates.
- `packages/db/seed-market-history.mjs` — on first start against an empty database, inserts deterministic historical trades for `RIL_INR`, `TATA_INR` and `SOL_INR` so charts, tickers and sparklines render immediately. It skips any market that already has seeded rows (`seed-*` IDs), so it is safe on every restart.
- `render.yaml` — optional Render Blueprint for recreating the service.
- `.github/workflows/keepalive.yml` — pings `/api/health` every 5 minutes so the free service does not spin down after 15 minutes of inactivity.

### Environment variables (Render dashboard)

| Key | Value |
| --- | --- |
| `DATABASE_URL` | External Database URL from Render Postgres (append `?sslmode=require`) |
| `NEXTAUTH_URL` | `https://<service>.onrender.com` |
| `NEXT_PUBLIC_BASE_URL` | `https://<service>.onrender.com` |
| `NEXT_PUBLIC_REST_API_URL` | `https://<service>.onrender.com/api/v1` |
| `NEXT_PUBLIC_WS_BASE_URL` | `wss://<service>.onrender.com/ws` |
| `NEXT_PUBLIC_BACKEND` | `/api/` |
| `NEXTAUTH_SECRET` | random secret (`openssl rand -hex 32`) |
| `JWT_SECRET` | random secret (`openssl rand -hex 32`) |
| `PG_POOL_MAX` | `2` (keeps Prisma connection pools small) |
| `RESEND_API_KEY`, `GITHUB_ID`, `GITHUB_SECRET` | optional — verification/password-reset emails and GitHub login stay disabled without them |

`NEXT_PUBLIC_*` values are baked into the Next.js bundle at build time; after changing them, trigger a manual deploy/rebuild in Render.

### Deploy steps

1. Create a Render **Postgres** instance (free plan works) and copy its **External Database URL**; append `?sslmode=require`.
2. In Render, **New → Web Service → Public Git Repository**, enter `https://github.com/jatinkumarsingh/exchange-lab`.
3. Set:
   - Runtime: **Docker**
   - Dockerfile Path: `./render/Dockerfile`
   - Branch: `main`
   - Region: `Oregon`
   - Instance Type: **Free**
   - Health Check Path: `/api/health`
   - Environment variables from the table above (paste all at once with **Add from .env**).
4. Click **Deploy**. Render builds the image and starts the stack; the URL is shown when the deploy finishes.
5. Verify:
   - `GET https://<service>.onrender.com/api/health` → `{"Health":"Server is Running"}`
   - `GET https://<service>.onrender.com/api/v1/tickers` → JSON
   - Sign up, place an order, and check the chart/order book update live.

### Free-tier limitations

- Free web services **spin down after 15 minutes without traffic** and cold-start in ~50 seconds. The keep-alive workflow prevents this while GitHub Actions is enabled. Workspace free instance hours are capped at **750 hours/month**.
- **Render's free Postgres expires after 30 days** (the current one expires 2027-01-20). Upgrade the database to a paid plan, or point `DATABASE_URL` at a free long-lived Postgres such as Neon and redeploy; the schema/view setup runs automatically at startup.
- 0.1 CPU / 512 MB RAM: fine for a demo, slow under load. Upgrade the Render instance for real traffic.
- Plain Postgres views replace TimescaleDB continuous aggregates; queries aggregate over the `trades` table directly.

### Updating the Render deployment

Push to `main` (or run **Manual Deploy** in Render). Startup runs `prisma db push` and recreates the kline views automatically.

---

# Option B — Self-managed Linux VM (full production setup)

Recommended production setup: a **single Linux VM** running the existing Docker Compose stack with **Caddy** as the public reverse proxy. Caddy terminates TLS (Let's Encrypt, auto-renewed), proxies WebSocket upgrades, and mirrors the Nginx routing in `nginx-sites.conf`.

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
