import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatOvers,
  computeRunRate,
  getBucketForRuns,
  scorePrediction,
  computeScoreboard,
  isOverLocked,
} from '../src/cricket.js';
import { hashPassword, verifyPassword, signToken, verifyToken } from '../src/auth.js';
import { checkRulesModeration, SlidingWindowRateLimiter } from '../src/moderation.js';
import { numbersAreGrounded } from '../src/ai.js';

const MOCK_MATCH = {
  id: 'm1',
  title: 'A vs B',
  venue: 'Test Ground',
  format: 'T20',
  overs_per_innings: 4,
  team1_name: 'Team A',
  team1_short: 'TA',
  team2_name: 'Team B',
  team2_short: 'TB',
  team1_players_json: JSON.stringify(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10', 'A11']),
  team2_players_json: JSON.stringify(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11']),
  current_cycle: 1,
  toss_text: 'TA won toss',
};

test('formatOvers counts only legal deliveries', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(1), '0.1');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(13), '2.1');
  assert.equal(formatOvers(36), '6.0');
});

test('computeRunRate computes accurate RR to 2 decimals', () => {
  assert.equal(computeRunRate(0, 0), 0);
  assert.equal(computeRunRate(12, 6), 12);
  assert.equal(computeRunRate(10, 8), 7.5);
  assert.equal(computeRunRate(50, 27), 11.11);
});

test('prediction buckets and scoring (10 exact, 3 adjacent, 0 miss)', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');

  assert.deepEqual(scorePrediction('0-5', 3), { points: 10, actualBucket: '0-5', outcome: 'exact' });
  assert.deepEqual(scorePrediction('6-10', 8), { points: 10, actualBucket: '6-10', outcome: 'exact' });
  assert.deepEqual(scorePrediction('11+', 16), { points: 10, actualBucket: '11+', outcome: 'exact' });
  assert.deepEqual(scorePrediction('0-5', 7), { points: 3, actualBucket: '6-10', outcome: 'adjacent' });
  assert.deepEqual(scorePrediction('6-10', 12), { points: 3, actualBucket: '11+', outcome: 'adjacent' });
  assert.deepEqual(scorePrediction('0-5', 14), { points: 0, actualBucket: '11+', outcome: 'miss' });
  assert.deepEqual(scorePrediction('11+', 2), { points: 0, actualBucket: '0-5', outcome: 'miss' });
});

test('computeScoreboard handles wides, wickets, legal balls & over locking accurately', () => {
  const balls = [
    {
      seq: 1,
      innings: 1,
      over_number: 1,
      ball_in_over: 1,
      legal_ball_in_over: 0,
      is_legal: 0,
      batter: 'A1',
      non_striker: 'A2',
      bowler: 'B6',
      runs_bat: 0,
      extras: 1,
      extra_type: 'wide',
      total_runs: 1,
      is_wicket: 0,
      event_code: 'Wd',
      total_team_runs: 1,
      total_wickets: 0,
      total_legal_balls: 0,
    },
    {
      seq: 2,
      innings: 1,
      over_number: 1,
      ball_in_over: 2,
      legal_ball_in_over: 1,
      is_legal: 1,
      batter: 'A1',
      non_striker: 'A2',
      bowler: 'B6',
      runs_bat: 4,
      extras: 0,
      total_runs: 4,
      is_wicket: 0,
      event_code: '4',
      total_team_runs: 5,
      total_wickets: 0,
      total_legal_balls: 1,
    },
    {
      seq: 3,
      innings: 1,
      over_number: 1,
      ball_in_over: 3,
      legal_ball_in_over: 2,
      is_legal: 1,
      batter: 'A1',
      non_striker: 'A2',
      bowler: 'B6',
      runs_bat: 0,
      extras: 0,
      total_runs: 0,
      is_wicket: 1,
      wicket_kind: 'bowled',
      player_out: 'A1',
      event_code: 'W',
      total_team_runs: 5,
      total_wickets: 1,
      total_legal_balls: 2,
    },
  ];

  const sb = computeScoreboard(MOCK_MATCH, balls);
  assert.equal(sb.runs, 5);
  assert.equal(sb.wickets, 1);
  assert.equal(sb.overs, '0.2');
  assert.equal(sb.legalBalls, 2);
  assert.equal(sb.runRate, 15);
  assert.equal(sb.nextPredictableOver, 2);
  assert.equal(isOverLocked(sb, 1, 1).locked, true);
  assert.equal(isOverLocked(sb, 1, 2).locked, false);
});

test('over locks immediately when even a wide is bowled as ball 1', () => {
  const balls = [
    {
      seq: 1,
      innings: 1,
      over_number: 1,
      ball_in_over: 1,
      legal_ball_in_over: 0,
      is_legal: 0,
      batter: 'A1',
      non_striker: 'A2',
      bowler: 'B6',
      runs_bat: 0,
      extras: 1,
      extra_type: 'wide',
      total_runs: 1,
      is_wicket: 0,
      event_code: 'Wd',
      total_team_runs: 1,
      total_wickets: 0,
      total_legal_balls: 0,
    },
  ];
  const sb = computeScoreboard(MOCK_MATCH, balls);
  assert.equal(sb.overs, '0.0');
  assert.equal(isOverLocked(sb, 1, 1).locked, true);
  assert.equal(isOverLocked(sb, 1, 2).locked, false);
});

test('password hashing and JWT signing verify securely', () => {
  const hash = hashPassword('Secret@123');
  assert.notEqual(hash, 'Secret@123');
  assert.equal(verifyPassword('Secret@123', hash), true);
  assert.equal(verifyPassword('WrongPass', hash), false);

  const token = signToken({ id: 7, email: 'fan@x.com', name: 'Fan', role: 'fan' });
  const payload = verifyToken(token);
  assert.equal(payload.sub, 7);
  assert.equal(payload.role, 'fan');
  assert.equal(verifyToken(`${token}tampered`), null);
});

test('chat moderation blocks abuse and permits normal cricket banter', () => {
  assert.equal(checkRulesModeration('What a massive six by Rohit!').flagged, false);
  assert.equal(checkRulesModeration('Classic cover drive, pure class!').flagged, false);
  assert.equal(checkRulesModeration('You are a fucking idiot').flagged, true);
  assert.equal(checkRulesModeration('Go die loser').flagged, true);
  assert.equal(checkRulesModeration('Free crypto double your money now!').flagged, true);
});

test('sliding window rate limiter enforces 5 messages per 10s', () => {
  const rl = new SlidingWindowRateLimiter(5, 10_000);
  const t0 = 1_000_000;
  for (let i = 0; i < 5; i += 1) {
    assert.equal(rl.check('u1', t0 + i * 200).allowed, true);
  }
  const blocked = rl.check('u1', t0 + 1500);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // After window expires, allowed again
  assert.equal(rl.check('u1', t0 + 10_100).allowed, true);
});

test('numeric grounding guard rejects invented numbers', () => {
  const allowed = new Set(['42', '24', '175', '175.0', '4', '2']);
  assert.equal(
    numbersAreGrounded('Rohit scored 42 runs off 24 balls with 4 fours and 2 sixes.', allowed),
    true
  );
  assert.equal(
    numbersAreGrounded('Rohit scored 99 runs off 24 balls.', allowed),
    false
  );
});

test('normalizeBallRow is idempotent on already-normalized camelCase balls', () => {
  const camelBalls = Array.from({ length: 6 }, (_, i) => ({
    seq: i + 1,
    innings: 1,
    over: 1,
    ballInOver: i + 1,
    legalBallInOver: i + 1,
    isLegal: true,
    batter: 'A1',
    nonStriker: 'A2',
    bowler: 'B6',
    runsBat: 2,
    extras: 0,
    totalRuns: 2,
    isWicket: false,
    eventCode: '2',
    totalTeamRuns: (i + 1) * 2,
    totalWickets: 0,
    totalLegalBalls: i + 1,
    overs: `0.${i + 1}`,
  }));

  const sb = computeScoreboard(MOCK_MATCH, camelBalls);
  assert.equal(sb.runs, 12);
  assert.equal(sb.legalBalls, 6);
  assert.equal(sb.overs, '1.0');
  assert.equal(sb.runRate, 12);
  assert.equal(sb.completedOvers, 1);
  assert.equal(sb.currentOver, 2);
  assert.notEqual(sb.currentBowler.name, 'B6');
});
