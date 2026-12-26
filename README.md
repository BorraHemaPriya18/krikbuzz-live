# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, grounded Q&A, over-runs predictions, moderated fan chat, offline PWA scorecard, wicket push notifications, and voice "Ask the match".

- **Architecture & trade-offs:** see [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Environment template:** see [.env.example](./.env.example)

## Quick Start

Requires Node.js **>= 22.5** (uses built-in `node:sqlite` for zero-config persistent WAL storage).

```bash
npm install
npm run build
npm start
```

Open **http://localhost:4000** — the always-live `demo` match automatically bowls a new delivery every **2.5 seconds** and loops seamlessly across cycles.

### Development Mode
```bash
npm run dev         # Backend with --watch on :4000
npm run dev:client  # Vite dev server on :5173 (proxies /api and /ws to :4000)
```

### Environment Variables (`.env.example`)
Copy `.env.example` to `.env` to customize ports, intervals, credentials, Redis scaling, or LLM providers:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4000` | HTTP & WebSocket server port |
| `JWT_SECRET` | dev secret | Change in production to sign HS256 Bearer tokens |
| `DB_PATH` | `./data/krikbuzz.db` | SQLite database file path |
| `DEMO_BALL_INTERVAL_MS` | `2500` | Demo simulator cadence (capped at `<= 3000` ms) |
| `ENABLE_SIMULATOR` | `true` | Set `false` on secondary instances when scaling with Redis |
| `DEMO_OVERS_PER_INNINGS` | `6` | Overs per innings for the `demo` match |
| `REDIS_URL` | *(unset)* | Optional Redis URL (e.g., `redis://localhost:6379`) to enable G1 pub/sub |
| `GEMINI_API_KEY` | *(unset)* | Optional Gemini API key (also supports `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`) |
| `CORS_ORIGIN` | `*` | Allowed CORS origins (comma-separated) |

> Without an LLM API key, Krikbuzz Live runs in **zero-key deterministic grounded mode** with full feature parity and zero external failures.

## Test Logins (seeded automatically on boot)

| Role | Email | Password | Permissions |
|---|---|---|---|
| **Fan** | `fan@krikbuzz.live` | `Fan@123` | Predictions, fan chat, Ask AI |
| **Admin** | `admin@krikbuzz.live` | `Admin@123` | All fan features + `POST /api/matches/:id/simulate` controls |

You can also create new fan accounts via **Sign Up** (`POST /api/auth/signup`), which always assigns `role: "fan"` server-side.

## Feature Status

| Area | Requirement | Status | Notes |
|---|---|---|---|
| **M1** | Auth & roles (`fan`, `admin`) | Complete | `scrypt` + HS256 JWT; role enforced server-side |
| **M2** | Live feed & scoreboard | Complete | Monotonic `seq`, legal-ball overs, CRR/RRR, full scorecard, looping `demo` match (`2.5s`/ball) |
| **M3** | Realtime WS + reconnect replay | Complete | 50-client test passed (`avg=8.0ms`, `max=11.5ms`); exact replay before live |
| **M4** | Predictions & leaderboard | Complete | `0-5`/`6-10`/`11+`, locked on first ball (even wides), DB `UNIQUE`, `10`/`3`/`0` scoring |
| **M5** | Fan chat, rate limit, moderation | Complete | Realtime WS, `5 msgs / 10s` (`429`), abuse moderation (`422`) |
| **M6** | Grounded AI commentary & Q&A | Complete | Non-blocking commentary, numeric hallucination guard, out-of-scope refusal |
| **M7** | Responsive UI, states, a11y, tests | Complete | Light-first theme + Dark toggle, mobile bottom nav, ARIA labels, unit/contract/load tests |
| **G1** | 2-instance Redis pub/sub hub | Implemented | Wired in `server/src/hub.js`; activates when `REDIS_URL` is configured (not live-tested without local Redis) |
| **G2** | AI innings summary (3 highlights) | Complete | Generated asynchronously and broadcast at innings end |
| **Bonus** | Push notifications for wickets | Complete | Opt-in browser Notification API + Service Worker + animated banners |
| **Bonus** | Offline PWA scorecard | Complete | `manifest.webmanifest`, `sw.js` (`v3`), `localStorage` snapshot + auto-resync |
| **Bonus** | Voice "Ask the match" | Complete | Web Speech API mic input + optional `speechSynthesis` read-aloud |

## Required API & WebSocket Contract

| Endpoint | Auth | Response / Behavior |
|---|---|---|
| `GET /api/health` | Public | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (role always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | `{ matches: [...] }` with live scoreboard summaries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...], lastSeq, since }` strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls ASC, then streams live `{ "type": "ball", "seq": ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` if locked or duplicate |
| `GET /api/matches/:id/leaderboard` | Public | `{ leaderboard: [...] }` ordered by points, exact hits, adjacent hits |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` → `201` + WS broadcast; `429` rate limit; `422` moderation |
| `POST /api/matches/:id/ask` | Public / Bearer | `{ question }` → `{ answer, grounded, refused, sources }` |
| `POST /api/matches/:id/simulate` | Admin only | `401` unauthenticated, `403` fan, `200` admin (`step`, `pause`, `resume`, `reset`) |

## Deployment

This repo includes ready-to-use manifests for long-running hosts that support WebSockets and the continuous demo ball simulator:

- **Render (`render.yaml` + `Dockerfile`):** Push to GitHub → New **Blueprint** → select repo (free tier, auto-generates `JWT_SECRET`, health check at `/api/health`).
- **Railway (`railway.json` + `Dockerfile`):** Push to GitHub → New Project → **Deploy from GitHub Repo** (set `JWT_SECRET` in Variables).
- **Docker:**
  ```bash
  docker build -t krikbuzz-live .
  docker run -p 4000:4000 -e JWT_SECRET=change-me krikbuzz-live
  ```

> **Note:** Serverless hosts (like Vercel Functions) are not recommended for the backend because they do not support long-lived `/ws` connections, the `2.5s` simulator loop, or persistent SQLite WAL files.

## Running Tests

```bash
npm run test:unit      # 10 unit tests: overs, RR, buckets, locking, auth, moderation, rate limit, grounding
npm run test:contract  # End-to-end REST & WebSocket contract suite
npm run test:load      # 50 concurrent WS clients (<1s fan-out) + reconnect replay verification
```

### Multi-Instance Scaling (G1)
```bash
# Instance 1 (runs simulator)
REDIS_URL=redis://localhost:6379 PORT=4000 ENABLE_SIMULATOR=true npm start

# Instance 2 (subscriber only)
REDIS_URL=redis://localhost:6379 PORT=4001 ENABLE_SIMULATOR=false npm start
```

## AI Usage Log

This project uses AI in two distinct ways:

1. **Development assistance:** Built collaboratively with an AI coding assistant (Google Antigravity) to scaffold modules, implement the REST/WS backend, React PWA frontend, light/dark design system, automated tests, and documentation. All critical paths were verified through automated unit/contract/load tests and end-to-end browser testing (which caught and led to fixing a real double-normalization bug in `server/src/cricket.js`).
2. **Runtime AI features (inside the app):**
   - *Ball-by-ball commentary:* Generated asynchronously from single-ball JSON only (never blocking WebSocket fan-out).
   - *Ask the match Q&A:* Answers grounded strictly in stored SQLite ball rows; out-of-scope questions are refused pre-LLM, and a numeric grounding guard rejects hallucinated figures.
   - *Innings summaries (G2):* 3 grounded highlights when an innings concludes.
   - *Chat moderation:* Deterministic leetspeak-aware rules combined with optional LLM classification (`HTTP 422`).
   - *Fallback mode:* When no external LLM key is set, all runtime AI endpoints operate safely in deterministic grounded mode.
