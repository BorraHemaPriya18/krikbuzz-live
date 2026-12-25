# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, grounded Q&A, over-runs predictions, moderated fan chat, offline PWA scorecard, wicket push notifications, and voice "Ask the match".

## Quick Start

Requires Node.js **>= 22.5** (uses built-in `node:sqlite` for zero-config persistent WAL storage).

```bash
npm install
npm run build
npm start
```

Open **http://localhost:4000** — the always-live `demo` match automatically bowls a new delivery every **2.5 seconds** and loops seamlessly across cycles.

### Demo Accounts (seeded on boot)
| Role  | Email | Password |
|-------|-------|----------|
| Fan   | `fan@krikbuzz.live` | `Fan@123` |
| Admin | `admin@krikbuzz.live` | `Admin@123` |

### Optional Environment Variables (`.env`)
Copy `.env.example` to `.env` to enable:
- **LLM providers** (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`): upgrades one-line ball commentary, "Ask the match" answers, innings summaries, and chat moderation. Without an API key, Krikbuzz Live runs in **zero-key deterministic grounded mode** with full feature parity.
- **Redis pub/sub (`REDIS_URL`)**: scales the WebSocket hub across multiple server instances (G1).

## Running Tests

```bash
npm run test:unit      # Cricket math, scoring, locking, auth, moderation, rate limit, grounding
npm run test:contract  # Full REST + WebSocket API contract tests
npm run test:load      # 50 concurrent WS clients (<1s fan-out) + reconnect replay verification
```

## API & WebSocket Contract

| Endpoint | Auth | Purpose |
|----------|------|---------|
| `GET /api/health` | Public | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (role always `fan`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Match list with live scoreboard summaries |
| `GET /api/matches/:id` | Public | Full scoreboard, batting/bowling tables, innings summaries |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Every ball after `seq` ordered ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order, then streams live `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`). Locked once over starts; 1 per fan/over |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked leaderboard (10 pts exact, 3 pts adjacent) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — 5 msgs/10s rate limit (`429`), AI moderation (`422`) |
| `POST /api/matches/:id/ask` | Public/Bearer | `{ question }` → grounded `{ answer, grounded, refused, sources }` |
| `POST /api/matches/:id/simulate` | Admin only | Step ball(s), pause, resume, or start next cycle |

## Scaling to 2 Instances with Redis Pub/Sub (G1)

```bash
# Terminal 1
REDIS_URL=redis://localhost:6379 PORT=4000 ENABLE_SIMULATOR=true npm start

# Terminal 2
REDIS_URL=redis://localhost:6379 PORT=4001 ENABLE_SIMULATOR=false npm start
```

Both instances publish/subscribe on `krikbuzz:events` with an `instanceId` origin check to prevent self-echo, while fanning out locally in sub-millisecond time.

## Bonus Features Included
- **Wicket Push Notifications**: Opt-in bell icon in the header uses the Notification API + Service Worker, plus animated in-app banners for wickets, sixes, and fours.
- **Offline PWA Scorecard**: `manifest.webmanifest` + Service Worker (`sw.js`) caches the app shell & match reads; `localStorage` keeps the latest scoreboard snapshot available offline with automatic reconnect replay when back online.
- **Voice "Ask the match"**: Mic button powered by the Web Speech API (`SpeechRecognition`) with live transcript and optional read-aloud (`speechSynthesis`).

## Walkthrough Notes

1. **How a reconnecting fan gets missed balls (no gaps, no duplicates):**
   - Each ball has a strictly monotonically increasing `seq` persisted in SQLite (`UNIQUE(match_id, seq)`), even across looping demo cycles.
   - On connect to `/ws?matchId=id&since=N`, the hub registers the socket with `isReplaying = true` **before** reading the database so any concurrent live balls land in `ws.replayBuffer`.
   - It sends all DB rows with `seq > N` ascending, then flushes buffered live balls with `seq > ws.lastSentSeq` ascending, then clears `isReplaying`. Live broadcasts check `payload.seq > ws.lastSentSeq` so duplicates are impossible.

2. **How we stop the AI from inventing stats:**
   - All cricket totals, rates, batting/bowling figures, extras, partnerships, and fall of wickets are computed deterministically from stored `balls` rows in SQL.
   - Out-of-scope questions (weather, umpire salaries, biographies, future predictions) are refused by a guardrail before reaching the LLM.
   - When an LLM responds, `numbersAreGrounded()` extracts every numeric token from the output and verifies it exists in the match facts JSON. Any hallucinated number causes the response to fall back to the verified deterministic fact engine.

3. **What breaks first at 100,000 fans:**
   - Single-process **SQLite write lock & single Node event loop** for WebSocket broadcasts (`JSON.stringify` + fan-out across 100k sockets + memory for TCP buffers).
   - **Mitigation path:** Shard WebSocket gateways horizontally behind a load balancer using Redis Pub/Sub (or NATS/Kafka) fan-out, pre-serialize each broadcast frame once per gateway, move primary storage from SQLite to PostgreSQL (write-primary + read-replicas) with Redis caching for `GET /api/matches` and `leaderboard`, and serve `balls?since=` hot tails from a bounded Redis stream/ring buffer before hitting Postgres.
