import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeBallRow } from './cricket.js';

export function createDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'T20 Mini',
      venue TEXT NOT NULL,
      overs_per_innings INTEGER NOT NULL DEFAULT 6,
      team1_name TEXT NOT NULL,
      team1_short TEXT NOT NULL,
      team1_color TEXT NOT NULL,
      team1_players_json TEXT NOT NULL,
      team2_name TEXT NOT NULL,
      team2_short TEXT NOT NULL,
      team2_color TEXT NOT NULL,
      team2_players_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      current_cycle INTEGER NOT NULL DEFAULT 1,
      toss_text TEXT NOT NULL DEFAULT '',
      result_text TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      legal_ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_bat INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      total_runs INTEGER NOT NULL,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_kind TEXT,
      player_out TEXT,
      commentary TEXT,
      event_code TEXT NOT NULL,
      total_team_runs INTEGER NOT NULL,
      total_wickets INTEGER NOT NULL,
      total_legal_balls INTEGER NOT NULL,
      overs_display TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle_seq ON balls(match_id, cycle, seq);

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      over_number INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      outcome TEXT,
      scored_at TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, user_id, cycle, innings, over_number),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pred_match_over ON predictions(match_id, cycle, innings, over_number);
    CREATE INDEX IF NOT EXISTS idx_pred_user ON predictions(match_id, user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages(match_id, id);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      team TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, innings),
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  const nowIso = () => new Date().toISOString();

  const stmts = {
    getUserByEmail: db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)'),
    getUserById: db.prepare('SELECT * FROM users WHERE id = ?'),
    insertUser: db.prepare(
      'INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)'
    ),

    listMatches: db.prepare('SELECT * FROM matches ORDER BY is_demo DESC, created_at ASC'),
    getMatch: db.prepare('SELECT * FROM matches WHERE id = ?'),
    upsertMatch: db.prepare(`
      INSERT INTO matches (
        id, title, format, venue, overs_per_innings,
        team1_name, team1_short, team1_color, team1_players_json,
        team2_name, team2_short, team2_color, team2_players_json,
        status, current_cycle, toss_text, result_text, is_demo, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `),
    updateMatchState: db.prepare(
      'UPDATE matches SET status = ?, current_cycle = ?, result_text = ?, updated_at = ? WHERE id = ?'
    ),

    getMaxSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?'),
    getBallsSince: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC'
    ),
    getBallsForCycle: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC'
    ),
    getBallsForCycleInnings: db.prepare(
      'SELECT * FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? ORDER BY seq ASC'
    ),
    getBallBySeq: db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?'),
    insertBall: db.prepare(`
      INSERT INTO balls (
        match_id, seq, cycle, innings, over_number, ball_in_over, legal_ball_in_over,
        is_legal, batter, non_striker, bowler, runs_bat, extras, extra_type, total_runs,
        is_wicket, wicket_kind, player_out, commentary, event_code,
        total_team_runs, total_wickets, total_legal_balls, overs_display, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateBallCommentary: db.prepare(
      'UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?'
    ),

    insertPrediction: db.prepare(`
      INSERT INTO predictions (
        match_id, user_id, cycle, innings, over_number, bucket, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `),
    getUserPredictions: db.prepare(`
      SELECT p.*, m.overs_per_innings
      FROM predictions p
      JOIN matches m ON m.id = p.match_id
      WHERE p.match_id = ? AND p.user_id = ?
      ORDER BY p.id DESC
      LIMIT 50
    `),
    getUnscoredPredictionsForOver: db.prepare(`
      SELECT * FROM predictions
      WHERE match_id = ? AND cycle = ? AND innings = ? AND over_number = ? AND scored_at IS NULL
    `),
    scorePredictionRow: db.prepare(`
      UPDATE predictions
      SET actual_runs = ?, actual_bucket = ?, points = ?, outcome = ?, scored_at = ?
      WHERE id = ?
    `),
    getLeaderboard: db.prepare(`
      SELECT
        u.id AS user_id,
        u.name AS name,
        u.role AS role,
        COALESCE(SUM(CASE WHEN p.points IS NOT NULL THEN p.points ELSE 0 END), 0) AS points,
        COUNT(p.id) AS predictions_count,
        SUM(CASE WHEN p.outcome = 'exact' THEN 1 ELSE 0 END) AS exact_hits,
        SUM(CASE WHEN p.outcome = 'adjacent' THEN 1 ELSE 0 END) AS adjacent_hits,
        SUM(CASE WHEN p.scored_at IS NOT NULL THEN 1 ELSE 0 END) AS scored_count
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id
      ORDER BY points DESC, exact_hits DESC, adjacent_hits DESC, u.name ASC
      LIMIT 50
    `),

    insertChat: db.prepare(`
      INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
    getChatHistory: db.prepare(`
      SELECT * FROM (
        SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT ?
      ) sub ORDER BY id ASC
    `),

    upsertInningsSummary: db.prepare(`
      INSERT INTO innings_summaries (
        match_id, cycle, innings, team, summary_text, highlights_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
        summary_text = excluded.summary_text,
        highlights_json = excluded.highlights_json
    `),
    getInningsSummaries: db.prepare(`
      SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC
    `),
  };

  function runTransaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  return {
    db,
    close() {
      db.close();
    },

    getUserByEmail(email) {
      return stmts.getUserByEmail.get(String(email).trim());
    },
    getUserById(id) {
      return stmts.getUserById.get(Number(id));
    },
    createUser({ email, passwordHash, name, role = 'fan' }) {
      const info = stmts.insertUser.run(
        String(email).trim().toLowerCase(),
        passwordHash,
        String(name).trim(),
        role,
        nowIso()
      );
      return stmts.getUserById.get(Number(info.lastInsertRowid));
    },

    listMatches() {
      return stmts.listMatches.all();
    },
    getMatch(matchId) {
      return stmts.getMatch.get(matchId);
    },
    upsertMatch(m) {
      const ts = nowIso();
      stmts.upsertMatch.run(
        m.id,
        m.title,
        m.format || 'T20 Mini',
        m.venue,
        m.oversPerInnings || 6,
        m.team1.name,
        m.team1.short,
        m.team1.color,
        JSON.stringify(m.team1.players),
        m.team2.name,
        m.team2.short,
        m.team2.color,
        JSON.stringify(m.team2.players),
        m.status || 'live',
        m.currentCycle || 1,
        m.tossText || '',
        m.resultText || null,
        m.isDemo ? 1 : 0,
        ts,
        ts
      );
    },
    updateMatchState(matchId, { status, currentCycle, resultText }) {
      stmts.updateMatchState.run(status, currentCycle, resultText ?? null, nowIso(), matchId);
    },

    getMaxSeq(matchId) {
      const row = stmts.getMaxSeq.get(matchId);
      return Number(row?.max_seq ?? 0);
    },
    getBallsSince(matchId, sinceSeq = 0) {
      return stmts.getBallsSince.all(matchId, Number(sinceSeq) || 0).map(normalizeBallRow);
    },
    getBallsForCycle(matchId, cycle) {
      return stmts.getBallsForCycle.all(matchId, Number(cycle)).map(normalizeBallRow);
    },
    getBallsForCycleInnings(matchId, cycle, innings) {
      return stmts.getBallsForCycleInnings
        .all(matchId, Number(cycle), Number(innings))
        .map(normalizeBallRow);
    },
    getBallBySeq(matchId, seq) {
      return normalizeBallRow(stmts.getBallBySeq.get(matchId, Number(seq)));
    },
    insertBall(ball) {
      const ts = ball.createdAt || nowIso();
      const info = stmts.insertBall.run(
        ball.matchId,
        ball.seq,
        ball.cycle,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.legalBallInOver,
        ball.isLegal ? 1 : 0,
        ball.batter,
        ball.nonStriker,
        ball.bowler,
        ball.runsBat,
        ball.extras,
        ball.extraType || null,
        ball.totalRuns,
        ball.isWicket ? 1 : 0,
        ball.wicketKind || null,
        ball.playerOut || null,
        ball.commentary || null,
        ball.eventCode,
        ball.totalTeamRuns,
        ball.totalWickets,
        ball.totalLegalBalls,
        ball.overs,
        ts
      );
      return normalizeBallRow({
        id: Number(info.lastInsertRowid),
        match_id: ball.matchId,
        seq: ball.seq,
        cycle: ball.cycle,
        innings: ball.innings,
        over_number: ball.over,
        ball_in_over: ball.ballInOver,
        legal_ball_in_over: ball.legalBallInOver,
        is_legal: ball.isLegal ? 1 : 0,
        batter: ball.batter,
        non_striker: ball.nonStriker,
        bowler: ball.bowler,
        runs_bat: ball.runsBat,
        extras: ball.extras,
        extra_type: ball.extraType || null,
        total_runs: ball.totalRuns,
        is_wicket: ball.isWicket ? 1 : 0,
        wicket_kind: ball.wicketKind || null,
        player_out: ball.playerOut || null,
        commentary: ball.commentary || null,
        event_code: ball.eventCode,
        total_team_runs: ball.totalTeamRuns,
        total_wickets: ball.totalWickets,
        total_legal_balls: ball.totalLegalBalls,
        overs_display: ball.overs,
        created_at: ts,
      });
    },
    updateBallCommentary(matchId, seq, commentary) {
      stmts.updateBallCommentary.run(commentary, matchId, Number(seq));
    },

    createPrediction({ matchId, userId, cycle, innings, over, bucket }) {
      const ts = nowIso();
      const info = stmts.insertPrediction.run(
        matchId,
        Number(userId),
        Number(cycle),
        Number(innings),
        Number(over),
        bucket,
        ts
      );
      return {
        id: Number(info.lastInsertRowid),
        matchId,
        userId: Number(userId),
        cycle: Number(cycle),
        innings: Number(innings),
        over: Number(over),
        bucket,
        points: null,
        actualRuns: null,
        actualBucket: null,
        outcome: null,
        createdAt: ts,
      };
    },
    getUserPredictions(matchId, userId) {
      return stmts.getUserPredictions.all(matchId, Number(userId)).map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        cycle: r.cycle,
        innings: r.innings,
        over: r.over_number,
        bucket: r.bucket,
        actualRuns: r.actual_runs,
        actualBucket: r.actual_bucket,
        points: r.points,
        outcome: r.outcome,
        scoredAt: r.scored_at,
        createdAt: r.created_at,
      }));
    },
    scoreOverPredictions({ matchId, cycle, innings, over, actualRuns, scorer }) {
      return runTransaction(() => {
        const pending = stmts.getUnscoredPredictionsForOver.all(
          matchId,
          Number(cycle),
          Number(innings),
          Number(over)
        );
        const ts = nowIso();
        const updates = [];
        for (const pred of pending) {
          const { points, actualBucket, outcome } = scorer(pred.bucket, actualRuns);
          stmts.scorePredictionRow.run(actualRuns, actualBucket, points, outcome, ts, pred.id);
          updates.push({
            id: pred.id,
            userId: pred.user_id,
            innings: pred.innings,
            over: pred.over_number,
            bucket: pred.bucket,
            actualRuns,
            actualBucket,
            points,
            outcome,
          });
        }
        return updates;
      });
    },
    getLeaderboard(matchId) {
      return stmts.getLeaderboard.all(matchId).map((r, idx) => ({
        rank: idx + 1,
        userId: r.user_id,
        name: r.name,
        role: r.role,
        points: Number(r.points),
        predictionsCount: Number(r.predictions_count),
        scoredCount: Number(r.scored_count),
        exactHits: Number(r.exact_hits),
        adjacentHits: Number(r.adjacent_hits),
      }));
    },

    createChatMessage({ matchId, userId, userName, userRole, text }) {
      const ts = nowIso();
      const info = stmts.insertChat.run(matchId, Number(userId), userName, userRole, text, ts);
      return {
        id: Number(info.lastInsertRowid),
        matchId,
        userId: Number(userId),
        userName,
        userRole,
        text,
        createdAt: ts,
      };
    },
    getChatHistory(matchId, limit = 50) {
      return stmts.getChatHistory.all(matchId, Math.min(200, Math.max(1, Number(limit) || 50))).map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        userName: r.user_name,
        userRole: r.user_role,
        text: r.text,
        createdAt: r.created_at,
      }));
    },

    saveInningsSummary({ matchId, cycle, innings, team, summaryText, highlights }) {
      const ts = nowIso();
      stmts.upsertInningsSummary.run(
        matchId,
        Number(cycle),
        Number(innings),
        team,
        summaryText,
        JSON.stringify(highlights),
        ts
      );
      return {
        matchId,
        cycle: Number(cycle),
        innings: Number(innings),
        team,
        summaryText,
        highlights,
        createdAt: ts,
      };
    },
    getInningsSummaries(matchId, cycle) {
      return stmts.getInningsSummaries.all(matchId, Number(cycle)).map((r) => ({
        matchId: r.match_id,
        cycle: r.cycle,
        innings: r.innings,
        team: r.team,
        summaryText: r.summary_text,
        highlights: JSON.parse(r.highlights_json || '[]'),
        createdAt: r.created_at,
      }));
    },
  };
}
