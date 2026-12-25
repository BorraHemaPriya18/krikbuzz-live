import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';

import { config, hasLlmProvider } from './config.js';
import { createDatabase } from './db.js';
import { seedDatabase } from './seed.js';
import {
  createAuthMiddleware,
  hashPassword,
  verifyPassword,
  signToken,
  sanitizeUser,
} from './auth.js';
import { computeScoreboard, isValidBucket, isOverLocked } from './cricket.js';
import { MatchHub } from './hub.js';
import { MatchSimulator } from './simulator.js';
import { chatRateLimiter, moderateChatMessage, SlidingWindowRateLimiter } from './moderation.js';
import { answerMatchQuestion } from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

export function createServerApp(options = {}) {
  const dbPath = options.dbPath ?? config.dbPath;
  const enableSimulator = options.enableSimulator ?? config.enableSimulator;
  const rateLimiter = options.rateLimiter ?? (options.freshRateLimiter ? new SlidingWindowRateLimiter(config.chatRateLimit.maxMessages, config.chatRateLimit.windowMs) : chatRateLimiter);

  const db = createDatabase(dbPath);
  seedDatabase(db);

  const getScoreboard = (matchId) => {
    const match = db.getMatch(matchId);
    if (!match) return null;
    const cycleBalls = db.getBallsForCycle(matchId, match.current_cycle);
    return computeScoreboard(match, cycleBalls);
  };

  const formatMatchSummary = (match) => {
    const sb = getScoreboard(match.id);
    return {
      id: match.id,
      title: match.title,
      format: match.format,
      venue: match.venue,
      oversPerInnings: Number(match.overs_per_innings),
      status: sb.status,
      cycle: Number(match.current_cycle),
      isDemo: Boolean(match.is_demo),
      tossText: match.toss_text,
      resultText: sb.resultText,
      team1: {
        name: match.team1_name,
        short: match.team1_short,
        color: match.team1_color,
      },
      team2: {
        name: match.team2_name,
        short: match.team2_short,
        color: match.team2_color,
      },
      scoreboard: {
        currentInnings: sb.currentInnings,
        battingTeam: sb.battingTeam,
        battingTeamShort: sb.battingTeamShort,
        runs: sb.runs,
        wickets: sb.wickets,
        overs: sb.overs,
        runRate: sb.runRate,
        target: sb.target,
        runsNeeded: sb.runsNeeded,
        ballsRemaining: sb.ballsRemaining,
        lastSeq: sb.lastSeq,
      },
    };
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: false,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  const server = http.createServer(app);
  const hub = new MatchHub({ server, db, getScoreboard });
  const simulator = new MatchSimulator({ db, hub, getScoreboard });
  const { requireAuth, optionalAuth, requireRole } = createAuthMiddleware((id) => db.getUserById(id));

  // Ensure demo match has initial balls so first GET /api/matches is immediately rich
  simulator.ensureDemoSeededBalls();

  // ---- Health ----
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.floor(process.uptime()),
      llmEnabled: hasLlmProvider(),
      hub: hub.getStats(),
      simulator: {
        running: simulator.running,
        pausedDemo: simulator.pausedMatches.has('demo'),
        intervalMs: config.demoBallIntervalMs,
      },
    });
  });

  // ---- Auth ----
  app.post('/api/auth/signup', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !email.includes('@') || email.length > 160) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    if (!name || name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Name must be between 2 and 80 characters' });
    }
    if (db.getUserByEmail(email)) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    // Server always forces role='fan' on public signup (prevent privilege escalation)
    const userRow = db.createUser({
      email,
      passwordHash: hashPassword(password),
      name,
      role: 'fan',
    });
    const user = sanitizeUser(userRow);
    const token = signToken(userRow);
    return res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const userRow = db.getUserByEmail(email);
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const user = sanitizeUser(userRow);
    const token = signToken(userRow);
    return res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // ---- Matches & Balls ----
  app.get('/api/matches', (_req, res) => {
    const matches = db.listMatches().map(formatMatchSummary);
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const scoreboard = getScoreboard(match.id);
    const summaries = db.getInningsSummaries(match.id, match.current_cycle);
    res.json({
      match: formatMatchSummary(match),
      scoreboard,
      summaries,
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const since = Math.max(0, Number.parseInt(req.query.since, 10) || 0);
    const balls = db.getBallsSince(match.id, since);
    const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : db.getMaxSeq(match.id);
    res.json({ balls, lastSeq, since });
  });

  app.get('/api/matches/:id/summaries', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const summaries = db.getInningsSummaries(match.id, match.current_cycle);
    res.json({ summaries });
  });

  // ---- Predictions & Leaderboard ----
  app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const innings = Number.parseInt(req.body?.innings, 10);
    const over = Number.parseInt(req.body?.over, 10);
    const bucket = String(req.body?.bucket || '').trim();

    if (!isValidBucket(bucket)) {
      return res.status(400).json({ error: 'Bucket must be one of: "0-5", "6-10", "11+"' });
    }
    if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
      return res.status(400).json({ error: 'Innings must be 1 or 2' });
    }
    if (!Number.isInteger(over) || over < 1 || over > match.overs_per_innings) {
      return res.status(400).json({
        error: `Over must be an integer between 1 and ${match.overs_per_innings}`,
      });
    }

    const scoreboard = getScoreboard(match.id);
    const lock = isOverLocked(scoreboard, innings, over);
    if (lock.locked) {
      return res.status(409).json({ error: lock.reason, locked: true });
    }

    try {
      const prediction = db.createPrediction({
        matchId: match.id,
        userId: req.user.id,
        cycle: match.current_cycle,
        innings,
        over,
        bucket,
      });
      return res.status(201).json({ prediction });
    } catch (err) {
      if (String(err.message).includes('UNIQUE constraint')) {
        return res.status(409).json({
          error: `You already submitted a prediction for Innings ${innings}, Over ${over}`,
          duplicate: true,
        });
      }
      throw err;
    }
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const predictions = db.getUserPredictions(match.id, req.user.id);
    res.json({ predictions });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const leaderboard = db.getLeaderboard(match.id);
    res.json({ leaderboard });
  });

  // ---- Fan Chat ----
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const messages = db.getChatHistory(match.id, limit);
    res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const text = String(req.body?.text || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Message text cannot be empty' });
    }
    if (text.length > 300) {
      return res.status(400).json({ error: 'Message must be 300 characters or fewer' });
    }

    // Enforce rate limit: 5 messages per 10 seconds per user
    const rateKey = `user:${req.user.id}`;
    const limitCheck = rateLimiter.check(rateKey);
    if (!limitCheck.allowed) {
      res.set('Retry-After', String(limitCheck.retryAfterSec));
      return res.status(429).json({
        error: `Rate limit exceeded: max ${config.chatRateLimit.maxMessages} messages per ${Math.round(
          config.chatRateLimit.windowMs / 1000
        )} seconds. Try again in ${limitCheck.retryAfterSec}s.`,
        retryAfterSec: limitCheck.retryAfterSec,
      });
    }

    // AI + deterministic moderation check
    const mod = await moderateChatMessage(text);
    if (mod.flagged) {
      return res.status(422).json({
        error: 'Message blocked by moderation policy',
        reason: mod.reason,
        moderated: true,
        provider: mod.provider,
      });
    }

    const message = db.createChatMessage({
      matchId: match.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
    });

    hub.broadcast(match.id, { type: 'chat', matchId: match.id, message });
    return res.status(201).json({ message, remainingInWindow: limitCheck.remaining });
  });

  // ---- AI Ask the Match ----
  app.post('/api/matches/:id/ask', optionalAuth, async (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const question = String(req.body?.question || '').trim();
    if (!question) {
      return res.status(400).json({ error: 'Question cannot be empty' });
    }
    if (question.length > 400) {
      return res.status(400).json({ error: 'Question must be 400 characters or fewer' });
    }

    const cycleBalls = db.getBallsForCycle(match.id, match.current_cycle);
    const scoreboard = computeScoreboard(match, cycleBalls);
    const result = await answerMatchQuestion(question, scoreboard, cycleBalls);
    return res.json(result);
  });

  // ---- Admin Simulation Controls ----
  app.post('/api/matches/:id/simulate', requireAuth, requireRole('admin'), (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) return res.status(404).json({ error: 'Match not found' });

    const action = String(req.body?.action || 'step').toLowerCase();

    if (action === 'pause') {
      const result = simulator.pause(match.id);
      return res.json(result);
    }
    if (action === 'resume') {
      const result = simulator.resume(match.id);
      return res.json(result);
    }
    if (action === 'reset') {
      const result = simulator.startNextCycle(match.id);
      return res.json(result);
    }

    const count = Math.min(18, Math.max(1, Number.parseInt(req.body?.count, 10) || 1));
    const balls = [];
    let lastResult = null;
    for (let i = 0; i < count; i += 1) {
      lastResult = simulator.stepMatch(match.id, { broadcast: true, asyncAi: true });
      balls.push(lastResult.ball);
    }

    return res.json({
      ball: lastResult.ball,
      balls,
      scoreboard: lastResult.scoreboard,
      overEnded: lastResult.overEnded,
      inningsEnded: lastResult.inningsEnded,
      matchCompleted: lastResult.matchCompleted,
      scoredPredictions: lastResult.scoredPredictions,
    });
  });

  // ---- Static frontend (production build) ----
  if (fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        return next();
      }
      return res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  }

  // ---- Global error handler ----
  app.use((err, _req, res, _next) => {
    console.error('[server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  if (enableSimulator) {
    simulator.start();
  }

  return {
    app,
    server,
    db,
    hub,
    simulator,
    async close() {
      simulator.stop();
      await hub.close();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    },
  };
}

// Start directly when executed as main module
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const instance = createServerApp();
  instance.server.listen(config.port, config.host, () => {
    console.log(
      `Krikbuzz Live listening on http://${config.host}:${config.port} (WS: /ws?matchId=demo, LLM: ${
        hasLlmProvider() ? 'enabled' : 'grounded-local'
      })`
    );
  });

  const shutdown = async () => {
    console.log('\nShutting down Krikbuzz Live...');
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
