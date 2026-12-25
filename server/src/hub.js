import { WebSocketServer, WebSocket } from 'ws';
import crypto from 'node:crypto';
import Redis from 'ioredis';
import { config } from './config.js';

const REDIS_CHANNEL = 'krikbuzz:events';

export class MatchHub {
  constructor({ server, db, getScoreboard }) {
    this.db = db;
    this.getScoreboard = getScoreboard;
    this.instanceId = crypto.randomBytes(6).toString('hex');
    /** @type {Map<string, Set<import('ws').WebSocket>>} */
    this.rooms = new Map();
    this.redisPub = null;
    this.redisSub = null;
    this.redisEnabled = false;

    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      perMessageDeflate: false,
    });

    this.wss.on('connection', (ws, req) => this.#handleConnection(ws, req));

    // Heartbeat to remove dead sockets cleanly
    this.heartbeat = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (ws.isAlive === false) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, 25_000);
    this.heartbeat.unref?.();

    if (config.redisUrl) {
      this.#initRedis(config.redisUrl);
    }
  }

  async #initRedis(redisUrl) {
    try {
      this.redisPub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.redisSub = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.redisPub.on('error', () => {});
      this.redisSub.on('error', () => {});
      await Promise.all([this.redisPub.connect(), this.redisSub.connect()]);
      await this.redisSub.subscribe(REDIS_CHANNEL);
      this.redisSub.on('message', (_channel, raw) => {
        try {
          const envelope = JSON.parse(raw);
          if (envelope.origin === this.instanceId) return; // avoid self-echo
          this.#fanOutLocal(envelope.matchId, envelope.payload);
        } catch {
          // ignore malformed pub/sub message
        }
      });
      this.redisEnabled = true;
      console.log(`[hub] Redis pub/sub enabled (${this.instanceId})`);
    } catch (err) {
      console.warn('[hub] Redis unavailable, falling back to local hub:', err.message);
      this.redisEnabled = false;
    }
  }

  #addClient(matchId, ws) {
    if (!this.rooms.has(matchId)) {
      this.rooms.set(matchId, new Set());
    }
    this.rooms.get(matchId).add(ws);
  }

  #removeClient(matchId, ws) {
    const room = this.rooms.get(matchId);
    if (!room) return;
    room.delete(ws);
    if (room.size === 0) {
      this.rooms.delete(matchId);
    }
  }

  #safeSend(ws, dataStr) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(dataStr);
      } catch {
        // socket closing
      }
    }
  }

  #handleConnection(ws, req) {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Math.max(0, Number.parseInt(sinceParam, 10) || 0) : null;

    const match = this.db.getMatch(matchId);
    if (!match) {
      this.#safeSend(
        ws,
        JSON.stringify({ type: 'error', error: `Match "${matchId}" not found` })
      );
      ws.close(1008, 'Match not found');
      return;
    }

    ws.isAlive = true;
    ws.matchId = matchId;
    // Replay state prevents missed or out-of-order balls during reconnect
    ws.isReplaying = true;
    ws.replayBuffer = [];
    ws.lastSentSeq = parsedSince ?? 0;

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('close', () => {
      this.#removeClient(matchId, ws);
    });

    ws.on('error', () => {
      this.#removeClient(matchId, ws);
    });

    // Optional client ping/sync message
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ping') {
          this.#safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (msg.type === 'sync') {
          const fromSeq = Math.max(0, Number.parseInt(msg.since, 10) || 0);
          const missed = this.db.getBallsSince(matchId, fromSeq);
          for (const ball of missed) {
            if (ball.seq > ws.lastSentSeq) {
              this.#safeSend(ws, JSON.stringify({ type: 'ball', ...ball }));
              ws.lastSentSeq = ball.seq;
            }
          }
          const sb = this.getScoreboard(matchId);
          this.#safeSend(ws, JSON.stringify({ type: 'scoreboard', scoreboard: sb }));
        }
      } catch {
        // ignore invalid client frame
      }
    });

    // Register in room BEFORE reading DB so any concurrent live balls are buffered
    this.#addClient(matchId, ws);

    // Send initial connected + scoreboard snapshot (if client did NOT request replay, or always for UI hydration)
    const scoreboard = this.getScoreboard(matchId);
    if (hasSince) {
      // 1. Replay every missed ball strictly in seq ASC order
      const missedBalls = this.db.getBallsSince(matchId, parsedSince);
      for (const ball of missedBalls) {
        this.#safeSend(ws, JSON.stringify({ type: 'ball', ...ball }));
        if (ball.seq > ws.lastSentSeq) ws.lastSentSeq = ball.seq;
      }

      // 2. Flush any live messages buffered during replay, preserving seq order & deduping balls
      const buffered = ws.replayBuffer.slice();
      ws.replayBuffer = [];
      ws.isReplaying = false;

      const bufferedBalls = buffered
        .filter((m) => m.type === 'ball' && m.seq > ws.lastSentSeq)
        .sort((a, b) => a.seq - b.seq);
      for (const m of bufferedBalls) {
        this.#safeSend(ws, JSON.stringify(m));
        ws.lastSentSeq = m.seq;
      }
      for (const m of buffered) {
        if (m.type !== 'ball') {
          this.#safeSend(ws, JSON.stringify(m));
        }
      }

      // 3. Send fresh scoreboard state after replay
      this.#safeSend(
        ws,
        JSON.stringify({
          type: 'connected',
          matchId,
          replayedCount: missedBalls.length,
          lastSeq: Math.max(ws.lastSentSeq, scoreboard.lastSeq),
          instanceId: this.instanceId,
          scoreboard,
        })
      );
    } else {
      // Fresh connection without since: set watermark to current maxSeq and send scoreboard snapshot
      ws.lastSentSeq = scoreboard.lastSeq;
      const buffered = ws.replayBuffer.slice();
      ws.replayBuffer = [];
      ws.isReplaying = false;

      this.#safeSend(
        ws,
        JSON.stringify({
          type: 'connected',
          matchId,
          replayedCount: 0,
          lastSeq: scoreboard.lastSeq,
          instanceId: this.instanceId,
          scoreboard,
        })
      );

      for (const m of buffered) {
        if (m.type === 'ball') {
          if (m.seq > ws.lastSentSeq) {
            this.#safeSend(ws, JSON.stringify(m));
            ws.lastSentSeq = m.seq;
          }
        } else {
          this.#safeSend(ws, JSON.stringify(m));
        }
      }
    }
  }

  #fanOutLocal(matchId, payload) {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;

    const encoded = JSON.stringify(payload);
    const isBall = payload.type === 'ball' && typeof payload.seq === 'number';

    for (const ws of room) {
      if (ws.isReplaying) {
        ws.replayBuffer.push(payload);
        continue;
      }
      if (isBall) {
        if (payload.seq <= ws.lastSentSeq) continue;
        ws.lastSentSeq = payload.seq;
      }
      this.#safeSend(ws, encoded);
    }
  }

  broadcast(matchId, payload) {
    // Always fan out locally immediately for sub-millisecond latency
    this.#fanOutLocal(matchId, payload);

    // Publish to Redis for sibling server instances (G1)
    if (this.redisEnabled && this.redisPub) {
      try {
        this.redisPub.publish(
          REDIS_CHANNEL,
          JSON.stringify({ origin: this.instanceId, matchId, payload })
        );
      } catch {
        // non-fatal
      }
    }
  }

  getStats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [matchId, room] of this.rooms.entries()) {
      byMatch[matchId] = room.size;
      totalClients += room.size;
    }
    return {
      totalClients,
      byMatch,
      redisEnabled: this.redisEnabled,
      instanceId: this.instanceId,
    };
  }

  async close() {
    clearInterval(this.heartbeat);
    for (const ws of this.wss.clients) {
      ws.close(1001, 'Server shutting down');
    }
    await new Promise((resolve) => this.wss.close(resolve));
    if (this.redisPub) this.redisPub.disconnect();
    if (this.redisSub) this.redisSub.disconnect();
  }
}
