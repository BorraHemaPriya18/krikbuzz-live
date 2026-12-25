import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServerApp } from '../src/index.js';
import { config } from '../src/config.js';

const CLIENT_COUNT = 50;
const MAX_LATENCY_MS = 1000;

async function main() {
  const instance = createServerApp({
    dbPath: ':memory:',
    enableSimulator: false,
  });

  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const { port } = instance.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}`;

  try {
    // Login as admin to trigger deterministic ball broadcasts
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.adminEmail, password: config.adminPassword }),
    });
    const { token: adminToken } = await loginRes.json();

    // Connect 50 concurrent WebSocket clients
    const sockets = [];
    const openPromises = [];
    for (let i = 0; i < CLIENT_COUNT; i += 1) {
      const ws = new WebSocket(`${wsUrl}/ws?matchId=demo`);
      sockets.push(ws);
      openPromises.push(
        new Promise((resolve, reject) => {
          ws.once('open', resolve);
          ws.once('error', reject);
        })
      );
    }
    await Promise.all(openPromises);
    console.log(`Connected ${CLIENT_COUNT} concurrent WebSocket clients.`);

    // Broadcast 3 balls and measure arrival latency at all 50 clients
    const allLatencies = [];
    for (let round = 1; round <= 3; round += 1) {
      const waiters = sockets.map(
        (ws) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Client timed out receiving ball')), 3000);
            const handler = (raw) => {
              const msg = JSON.parse(String(raw));
              if (msg.type === 'ball') {
                clearTimeout(timer);
                ws.off('message', handler);
                resolve({ seq: msg.seq, receivedAt: performance.now() });
              }
            };
            ws.on('message', handler);
          })
      );

      const tStart = performance.now();
      const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'step', count: 1 }),
      });
      const simData = await simRes.json();
      const targetSeq = simData.ball.seq;

      const results = await Promise.all(waiters);
      for (const r of results) {
        assert.equal(r.seq, targetSeq, 'Every client must receive the exact ball seq');
        allLatencies.push(r.receivedAt - tStart);
      }
    }

    const maxLat = Math.max(...allLatencies);
    const avgLat = allLatencies.reduce((a, b) => a + b, 0) / allLatencies.length;
    const sorted = [...allLatencies].sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];

    console.log(
      `Fan-out (50 clients × 3 balls = ${allLatencies.length} deliveries): avg=${avgLat.toFixed(
        1
      )}ms, p95=${p95.toFixed(1)}ms, max=${maxLat.toFixed(1)}ms`
    );
    assert.ok(maxLat < MAX_LATENCY_MS, `Expected max latency < ${MAX_LATENCY_MS}ms, got ${maxLat}ms`);

    // Reconnect replay test: disconnect 1 client, bowl 5 balls, reconnect with ?since=<lastSeq>
    const lastSeqBeforeDisconnect = instance.db.getMaxSeq('demo');
    sockets[0].close();
    await new Promise((r) => setTimeout(r, 80));

    for (let i = 0; i < 5; i += 1) {
      await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'step', count: 1 }),
      });
    }

    const reconnectWs = new WebSocket(`${wsUrl}/ws?matchId=demo&since=${lastSeqBeforeDisconnect}`);
    const replayedSeqs = await new Promise((resolve, reject) => {
      const seqs = [];
      const timer = setTimeout(() => reject(new Error('Reconnect replay timed out')), 3000);
      reconnectWs.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') {
          seqs.push(msg.seq);
          if (seqs.length === 5) {
            clearTimeout(timer);
            resolve(seqs);
          }
        }
      });
    });

    const expected = [1, 2, 3, 4, 5].map((d) => lastSeqBeforeDisconnect + d);
    assert.deepEqual(replayedSeqs, expected);
    console.log(`Reconnect replay OK: received exact missed seqs ${JSON.stringify(replayedSeqs)}`);

    reconnectWs.close();
    for (const ws of sockets.slice(1)) ws.close();
    console.log('LOAD TEST PASSED!');
  } finally {
    await instance.close();
  }
}

main().catch((err) => {
  console.error('LOAD TEST FAILED:', err);
  process.exit(1);
});
