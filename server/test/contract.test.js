import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServerApp } from '../src/index.js';
import { config } from '../src/config.js';

async function startTestServer() {
  const instance = createServerApp({
    dbPath: ':memory:',
    enableSimulator: false,
    freshRateLimiter: true,
  });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const addr = instance.server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const wsUrl = `ws://127.0.0.1:${addr.port}`;
  return { instance, baseUrl, wsUrl };
}

async function jsonReq(baseUrl, path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

function waitForMessages(ws, predicate, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const msgs = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for WS messages. Received: ${JSON.stringify(msgs.map((m) => m.type))}`));
    }, timeoutMs);

    const onMsg = (raw) => {
      const parsed = JSON.parse(String(raw));
      msgs.push(parsed);
      if (predicate(msgs)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msgs);
      }
    };
    ws.on('message', onMsg);
  });
}

test('Full API & WebSocket Contract Suite', async (t) => {
  const { instance, baseUrl, wsUrl } = await startTestServer();
  t.after(async () => {
    await instance.close();
  });

  // 1. Health
  const health = await jsonReq(baseUrl, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  // 2. Auth signup (role escalation blocked) & login
  const signup = await jsonReq(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: {
      email: 'priya@test.com',
      password: 'Password@123',
      name: 'Priya Test',
      role: 'admin', // attacker tries to escalate role
    },
  });
  assert.equal(signup.status, 201);
  assert.ok(signup.data.token);
  assert.equal(signup.data.user.role, 'fan');
  const fanToken = signup.data.token;

  const dupSignup = await jsonReq(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'priya@test.com', password: 'Password@123', name: 'Priya Dup' },
  });
  assert.equal(dupSignup.status, 409);

  const adminLogin = await jsonReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: config.adminEmail, password: config.adminPassword },
  });
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.data.user.role, 'admin');
  const adminToken = adminLogin.data.token;

  // 3. Matches & sequenced balls
  const matches = await jsonReq(baseUrl, '/api/matches');
  assert.equal(matches.status, 200);
  assert.ok(matches.data.matches.some((m) => m.id === 'demo'));

  const allBallsRes = await jsonReq(baseUrl, '/api/matches/demo/balls?since=0');
  assert.equal(allBallsRes.status, 200);
  assert.ok(allBallsRes.data.balls.length >= 12);
  const initialSeq = allBallsRes.data.lastSeq;

  // 4. Simulate is admin-only
  const simNoAuth = await jsonReq(baseUrl, '/api/matches/demo/simulate', { method: 'POST' });
  assert.equal(simNoAuth.status, 401);
  const simFan = await jsonReq(baseUrl, '/api/matches/demo/simulate', {
    method: 'POST',
    token: fanToken,
  });
  assert.equal(simFan.status, 403);
  const simAdmin = await jsonReq(baseUrl, '/api/matches/demo/simulate', {
    method: 'POST',
    token: adminToken,
    body: { count: 2 },
  });
  assert.equal(simAdmin.status, 200);
  assert.equal(simAdmin.data.balls.length, 2);
  assert.equal(simAdmin.data.ball.seq, initialSeq + 2);

  // 5. WebSocket replay-before-live with ?since=<seq>
  const ws = new WebSocket(`${wsUrl}/ws?matchId=demo&since=${initialSeq}`);
  const replayedPromise = waitForMessages(
    ws,
    (msgs) => msgs.filter((m) => m.type === 'ball').length >= 2 && msgs.some((m) => m.type === 'connected')
  );
  const replayed = await replayedPromise;
  const replayedBalls = replayed.filter((m) => m.type === 'ball');
  assert.equal(replayedBalls[0].seq, initialSeq + 1);
  assert.equal(replayedBalls[1].seq, initialSeq + 2);

  // Next live ball arrives over the same WS with seq = initialSeq + 3
  const livePromise = waitForMessages(ws, (msgs) => msgs.some((m) => m.type === 'ball' && m.seq === initialSeq + 3));
  await jsonReq(baseUrl, '/api/matches/demo/simulate', {
    method: 'POST',
    token: adminToken,
  });
  const liveMsgs = await livePromise;
  assert.equal(liveMsgs.filter((m) => m.type === 'ball')[0].seq, initialSeq + 3);
  ws.close();

  // 6. Predictions: lock check, duplicate check, scoring & leaderboard
  const detail = await jsonReq(baseUrl, '/api/matches/demo');
  const nextOver = detail.data.scoreboard.nextPredictableOver;
  const inn = detail.data.scoreboard.currentInnings;

  // Already-started over 1 must be locked (409)
  const lockedPred = await jsonReq(baseUrl, '/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: 1, over: 1, bucket: '6-10' },
  });
  assert.equal(lockedPred.status, 409);

  // Invalid bucket must return 400
  const badBucket = await jsonReq(baseUrl, '/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: inn, over: nextOver, bucket: '99+' },
  });
  assert.equal(badBucket.status, 400);

  // Valid prediction succeeds (201)
  const goodPred = await jsonReq(baseUrl, '/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: inn, over: nextOver, bucket: '6-10' },
  });
  assert.equal(goodPred.status, 201);

  // Duplicate prediction for same over returns 409
  const dupPred = await jsonReq(baseUrl, '/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: inn, over: nextOver, bucket: '11+' },
  });
  assert.equal(dupPred.status, 409);

  // Simulate forward until that over completes and verify prediction scored
  for (let i = 0; i < 16; i += 1) {
    const step = await jsonReq(baseUrl, '/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
    });
    if (step.data.scoreboard.completedOvers >= nextOver || step.data.scoreboard.currentInnings > inn) {
      break;
    }
  }
  const lb = await jsonReq(baseUrl, '/api/matches/demo/leaderboard');
  assert.equal(lb.status, 200);
  assert.equal(lb.data.leaderboard.length, 1);
  assert.equal(lb.data.leaderboard[0].name, 'Priya Test');
  assert.ok([0, 3, 10].includes(lb.data.leaderboard[0].points));

  // 7. Fan chat: AI moderation (422) & rate limit (429)
  const abusive = await jsonReq(baseUrl, '/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'You are a fucking idiot' },
  });
  assert.equal(abusive.status, 422);
  assert.equal(abusive.data.moderated, true);

  // Fresh fan to test exact 5 msgs / 10s rate limit (abusive msg above consumed 1 slot!)
  const fan2 = await jsonReq(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { email: 'virat@test.com', password: 'Password@123', name: 'Virat Fan' },
  });
  for (let i = 1; i <= 5; i += 1) {
    const okChat = await jsonReq(baseUrl, '/api/matches/demo/chat', {
      method: 'POST',
      token: fan2.data.token,
      body: { text: `Great over #${i}!` },
    });
    assert.equal(okChat.status, 201);
  }
  const rateLimited = await jsonReq(baseUrl, '/api/matches/demo/chat', {
    method: 'POST',
    token: fan2.data.token,
    body: { text: 'Sixth message too fast!' },
  });
  assert.equal(rateLimited.status, 429);

  // 8. Ask the match: grounded stat & refusal for unanswerable question
  const askTop = await jsonReq(baseUrl, '/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'Who is the top scorer?' },
  });
  assert.equal(askTop.status, 200);
  assert.ok(askTop.data.answer.length > 10);
  assert.equal(askTop.data.refused, false);

  const askWeather = await jsonReq(baseUrl, '/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the weather tomorrow and what is the umpire salary?' },
  });
  assert.equal(askWeather.status, 200);
  assert.equal(askWeather.data.refused, true);
});
