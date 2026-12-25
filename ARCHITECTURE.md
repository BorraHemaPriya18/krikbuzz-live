# Krikbuzz Live — Architecture

## System Overview

```mermaid
flowchart LR
  subgraph Client["Web Client (React + Vite PWA)"]
    UI["Mobile-First UI (Light/Dark)"]
    SW["Service Worker (sw.js) + Offline Cache"]
    WSClient["Reconnecting WS Client (?since=lastSeq)"]
    Voice["Web Speech API (Voice Ask)"]
  end

  subgraph Server["Node.js + Express + ws Server"]
    API["REST API (/api/*)"]
    Auth["Auth & RBAC (scrypt + HS256 JWT)"]
    Hub["WebSocket Hub (/ws, Replay Buffer)"]
    Sim["Ball Simulator (demo, 2.5s/ball)"]
    Mod["Rate Limiter (5/10s) + Moderation"]
    AI["AI Layer (LLM Adapter + Grounding Guard)"]
    Engine["Cricket Domain Engine (cricket.js)"]
  end

  subgraph Storage["Persistence & Optional Scale-Out"]
    DB[("SQLite (node:sqlite, WAL)")]
    Redis[("Redis Pub/Sub (optional, G1)")]
  end

  LLM["External LLM (Gemini / Groq / OpenRouter / OpenAI)"]

  UI <--> API
  UI <--> WSClient
  UI --- SW
  UI --- Voice
  WSClient <--> Hub
  API --> Auth
  API --> Mod
  API --> Engine
  API --> AI
  Sim --> Engine
  Sim --> DB
  Sim --> Hub
  Sim -. "async (non-blocking)" .-> AI
  API <--> DB
  Hub <--> DB
  Hub -. "REDIS_URL set" .-> Redis
  AI -. "API key set" .-> LLM
```

## Data Model

All entities are persisted in SQLite (`data/krikbuzz.db`) with `WAL` journaling, `busy_timeout = 5000`, and `foreign_keys = ON`.

```mermaid
erDiagram
  users ||--o{ predictions : submits
  users ||--o{ chat_messages : sends
  matches ||--o{ balls : records
  matches ||--o{ predictions : tracks
  matches ||--o{ chat_messages : hosts
  matches ||--o{ innings_summaries : summarizes

  users {
    int id PK
    text email UK
    text password_hash
    text name
    text role "fan | admin"
    text created_at
  }

  matches {
    text id PK "demo | ind-aus"
    text title
    text venue
    int overs_per_innings
    text status "live | completed"
    int current_cycle
    int is_demo
    text toss_text
    text result_text
  }

  balls {
    int id PK
    text match_id FK
    int seq "UNIQUE(match_id, seq)"
    int cycle
    int innings
    int over_number
    int ball_in_over
    int legal_ball_in_over
    int is_legal "0 | 1"
    text batter
    text non_striker
    text bowler
    int runs_bat
    int extras
    text extra_type
    int total_runs
    int is_wicket
    text wicket_kind
    text player_out
    text event_code
    text commentary
    int total_team_runs
    int total_wickets
    int total_legal_balls
    text overs_display
  }

  predictions {
    int id PK
    text match_id FK
    int user_id FK
    int cycle
    int innings
    int over_number
    text bucket "0-5 | 6-10 | 11+"
    int actual_runs
    text actual_bucket
    int points "10 | 3 | 0"
    text outcome "exact | adjacent | miss"
    text scored_at
  }

  chat_messages {
    int id PK
    text match_id FK
    int user_id FK
    text user_name
    text user_role
    text text
    text created_at
  }

  innings_summaries {
    int id PK
    text match_id FK
    int cycle
    int innings
    text team
    text summary_text
    text highlights_json
  }
```

### Key Constraints & Indexes
- `UNIQUE(match_id, seq)` on `balls`: guarantees strict monotonic sequencing and idempotent replay even when the `demo` match loops across cycles (`cycle` increments while `seq` keeps increasing).
- `UNIQUE(match_id, user_id, cycle, innings, over_number)` on `predictions`: prevents double predictions atomically at the database layer (`HTTP 409`).
- `idx_balls_match_seq` and `idx_balls_match_cycle_seq`: fast `since=<seq>` replay and current-cycle scoreboard computation.
- `idx_pred_match_over`: fast transactional scoring when an over finishes.

## Critical Flows

### 1. Reconnect Replay Without Missed or Duplicate Balls

```mermaid
sequenceDiagram
  participant C as WebSocket Client
  participant H as MatchHub
  participant DB as SQLite

  C->>H: Connect /ws?matchId=demo&since=42
  H->>H: Register socket with isReplaying=true, replayBuffer=[]
  H->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
  Note over H: Any live ball arriving now is appended to replayBuffer
  DB-->>H: Balls [43, 44, 45]
  H-->>C: Send ball 43, 44, 45 (update lastSentSeq=45)
  H->>H: Flush replayBuffer balls with seq > 45 sorted ASC
  H->>H: Set isReplaying=false
  H-->>C: Send connected + latest scoreboard snapshot
  Note over C,H: Live broadcasts check payload.seq > ws.lastSentSeq
```

### 2. Grounded AI & Hallucination Prevention

```mermaid
flowchart TD
  Q["Fan Question: POST /api/matches/:id/ask"] --> OOS{"Out-of-scope guardrail?"}
  OOS -- "Yes (weather, salary, bio, future)" --> Refuse["Return grounded refusal (refused: true)"]
  OOS -- "No" --> Facts["Build matchFacts deterministically from SQLite balls"]
  Facts --> Local["Compute verified deterministic answer"]
  Facts --> HasLLM{"LLM API key configured?"}
  HasLLM -- "No" --> ServeLocal["Return deterministic answer (grounded-local)"]
  HasLLM -- "Yes" --> CallLLM["Call LLM (temp 0.1) with JSON facts only"]
  CallLLM --> Guard["numbersAreGrounded(): verify every number exists in matchFacts"]
  Guard -- "All grounded" --> ServeLLM["Return LLM answer"]
  Guard -- "Invented number detected" --> ServeLocal
```

Ball commentary (`generateBallCommentary`) runs **after** each ball is persisted and broadcast over WebSocket, so LLM latency never blocks the live feed.

## Key Engineering Trade-offs

| Decision | Choice Made | Why | Trade-off / Future Evolution |
|---|---|---|---|
| **Database** | Built-in `node:sqlite` (WAL) | Zero native compilation, instant local setup, ACID transactions, unique constraints | Single-writer bottleneck at high concurrency; swap to PostgreSQL for multi-node production |
| **Auth** | Native `crypto.scrypt` + HS256 JWT | Zero crypto dependencies, timing-safe checks, stateless Bearer verification | No server-side revocation list yet (add short TTL + refresh tokens for enterprise use) |
| **Realtime Transport** | Native `ws` with room map + optional Redis pub/sub | Minimal overhead (<15ms max latency to 50 clients), clean query-param replay contract | No Socket.IO fallback transports; modern browsers & test harnesses use native WebSockets |
| **AI Strategy** | Optional LLM adapters + deterministic grounded fallback | Works reliably with zero API keys and mathematically prevents invented numbers | Fallback phrasing is templated rather than free-form prose when no LLM key is set |
| **Demo Looping** | Monotonic `seq` + incrementing `cycle` | Reconnecting clients never experience `seq` resets or duplicate keys | Historical `balls?since=0` spans prior cycles (UI filters scoreboard by current `cycle`) |
| **Mutations** | REST for writes (predictions, chat, simulate) + WS for fan-out | Clear HTTP status codes (`401`, `403`, `409`, `422`, `429`) for tests & clients | Slightly extra HTTP overhead vs multiplexed WS RPC |
| **Frontend State** | Single-build React + Vite SPA served by Express | Single command (`npm start`) serves API, WS, and PWA on one origin | Separate CDN deployment would further reduce API server load at scale |

## What Breaks First at 100,000 Fans

1. **Single Node Event Loop & Socket Memory:** Fanning out JSON frames to 100k sockets inside one process saturates CPU (serialization + syscalls) and RAM (per-socket TLS/TCP buffers).
2. **SQLite Write Lock:** Concurrent chat messages, predictions, and ball inserts serialize on a single SQLite writer.
3. **Cold Reconnect Thunder-Herd:** Thousands of clients reconnecting simultaneously with `?since=` after a network blip would hammer the database.

### Mitigation Path
- Run multiple stateless WebSocket gateway instances behind a load balancer connected via **Redis Pub/Sub** (already implemented in `server/src/hub.js` when `REDIS_URL` is set) or Kafka/NATS.
- Pre-serialize each broadcast frame once per gateway instead of per socket, and apply backpressure/drop policies for slow consumers.
- Migrate primary storage to **PostgreSQL** (primary + read replicas) with Redis caching for `GET /api/matches`, `leaderboard`, and the hot tail of `balls?since=<seq>` (Redis Stream / ring buffer).
- Offload static SPA/PWA assets to a CDN with aggressive immutable caching on hashed Vite bundles.
