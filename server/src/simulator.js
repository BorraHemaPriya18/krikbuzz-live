import { config } from './config.js';
import { computeScoreboard, formatOvers, scorePrediction } from './cricket.js';
import {
  buildGroundedBallCommentary,
  generateBallCommentary,
  generateInningsSummary,
} from './ai.js';

function weightedPick(entries) {
  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  let r = Math.random() * total;
  for (const entry of entries) {
    r -= entry.weight;
    if (r <= 0) return entry.value;
  }
  return entries[entries.length - 1].value;
}

function generateDeliveryOutcome({ over, oversPerInnings, wickets, isChasing, requiredRunRate }) {
  const isDeath = over >= Math.max(2, oversPerInnings - 1);
  const desperate = isChasing && requiredRunRate !== null && requiredRunRate >= 10;
  const highWickets = wickets >= 6;

  // Extras probability (~7%)
  const outcome = weightedPick([
    { value: { runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false, eventCode: '0' }, weight: isDeath ? 16 : 26 },
    { value: { runsBat: 1, extras: 0, extraType: null, isLegal: true, isWicket: false, eventCode: '1' }, weight: 28 },
    { value: { runsBat: 2, extras: 0, extraType: null, isLegal: true, isWicket: false, eventCode: '2' }, weight: 12 },
    { value: { runsBat: 3, extras: 0, extraType: null, isLegal: true, isWicket: false, eventCode: '3' }, weight: 2 },
    { value: { runsBat: 4, extras: 0, extraType: null, isLegal: true, isWicket: false, eventCode: '4' }, weight: isDeath || desperate ? 18 : 13 },
    { value: { runsBat: 6, extras: 0, extraType: null, isLegal: true, isWicket: false, eventCode: '6' }, weight: isDeath || desperate ? 12 : 6 },
    { value: { runsBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: true, eventCode: 'W' }, weight: highWickets ? 4 : isDeath ? 9 : 6 },
    { value: { runsBat: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false, eventCode: 'Wd' }, weight: 4 },
    { value: { runsBat: 0, extras: 1, extraType: 'noball', isLegal: false, isWicket: false, eventCode: 'Nb' }, weight: 1.5 },
    { value: { runsBat: 0, extras: 1, extraType: 'legbye', isLegal: true, isWicket: false, eventCode: '1lb' }, weight: 1.5 },
  ]);

  if (outcome.isWicket) {
    const kind = weightedPick([
      { value: 'caught', weight: 50 },
      { value: 'bowled', weight: 24 },
      { value: 'lbw', weight: 14 },
      { value: 'run out', weight: 7 },
      { value: 'stumped', weight: 5 },
    ]);
    return { ...outcome, wicketKind: kind };
  }

  return { ...outcome, wicketKind: null };
}

export class MatchSimulator {
  constructor({ db, hub, getScoreboard }) {
    this.db = db;
    this.hub = hub;
    this.getScoreboard = getScoreboard;
    this.timer = null;
    this.running = false;
    this.pausedMatches = new Set();
    this.resetCooldownUntil = new Map();
  }

  ensureDemoSeededBalls() {
    const demo = this.db.getMatch('demo');
    if (!demo) return;
    const existing = this.db.getBallsForCycle('demo', demo.current_cycle);
    if (existing.length === 0) {
      // Pre-bowl 12 balls (2 overs) so first-time visitors immediately see live stats, charts & feed
      for (let i = 0; i < 12; i += 1) {
        this.stepMatch('demo', { broadcast: false, asyncAi: false });
      }
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.ensureDemoSeededBalls();

    this.timer = setInterval(() => {
      if (this.pausedMatches.has('demo')) return;
      const cooldown = this.resetCooldownUntil.get('demo') || 0;
      if (Date.now() < cooldown) return;

      try {
        const res = this.stepMatch('demo', { broadcast: true, asyncAi: true });
        if (res?.matchCompleted) {
          // Hold final result briefly so fans enjoy the summary, then loop into next cycle!
          this.resetCooldownUntil.set('demo', Date.now() + 7500);
          setTimeout(() => {
            if (!this.running || this.pausedMatches.has('demo')) return;
            this.startNextCycle('demo');
          }, 7600).unref?.();
        }
      } catch (err) {
        console.error('[simulator] error ticking demo match:', err);
      }
    }, config.demoBallIntervalMs);

    this.timer.unref?.();
    console.log(
      `[simulator] Always-live demo match running (${config.demoBallIntervalMs}ms/ball)`
    );
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  pause(matchId = 'demo') {
    this.pausedMatches.add(matchId);
    return { matchId, paused: true };
  }

  resume(matchId = 'demo') {
    this.pausedMatches.delete(matchId);
    return { matchId, paused: false };
  }

  startNextCycle(matchId = 'demo') {
    const match = this.db.getMatch(matchId);
    if (!match) return null;
    const nextCycle = Number(match.current_cycle || 1) + 1;
    this.db.updateMatchState(matchId, {
      status: 'live',
      currentCycle: nextCycle,
      resultText: null,
    });
    this.resetCooldownUntil.delete(matchId);

    // Broadcast fresh cycle scoreboard (seq stays strictly increasing!)
    const scoreboard = this.getScoreboard(matchId);
    this.hub.broadcast(matchId, {
      type: 'match_reset',
      matchId,
      cycle: nextCycle,
      scoreboard,
    });
    return { matchId, cycle: nextCycle, scoreboard };
  }

  stepMatch(matchId, { broadcast = true, asyncAi = true } = {}) {
    const match = this.db.getMatch(matchId);
    if (!match) throw new Error(`Match "${matchId}" not found`);

    let cycle = Number(match.current_cycle || 1);
    let cycleBalls = this.db.getBallsForCycle(matchId, cycle);
    let sbBefore = computeScoreboard(match, cycleBalls);

    // If match already completed and admin manually steps, start next cycle seamlessly
    if (sbBefore.status === 'completed') {
      cycle += 1;
      this.db.updateMatchState(matchId, { status: 'live', currentCycle: cycle, resultText: null });
      cycleBalls = [];
      sbBefore = computeScoreboard({ ...match, current_cycle: cycle, status: 'live' }, cycleBalls);
    }

    const innings = sbBefore.currentInnings;
    const activeInn = sbBefore.innings[innings - 1];
    const overNumber = Math.floor(activeInn.legalBalls / 6) + 1;
    const prevBallsInOver = cycleBalls.filter((b) => b.innings === innings && b.over === overNumber);
    const ballInOver = prevBallsInOver.length + 1;

    const outcome = generateDeliveryOutcome({
      over: overNumber,
      oversPerInnings: sbBefore.oversPerInnings,
      wickets: activeInn.wickets,
      isChasing: innings === 2,
      requiredRunRate: sbBefore.requiredRunRate,
    });

    const isLegal = outcome.isLegal;
    const newLegalBalls = activeInn.legalBalls + (isLegal ? 1 : 0);
    const legalBallInOver = isLegal
      ? ((activeInn.legalBalls % 6) + 1)
      : (activeInn.legalBalls % 6);
    const totalRuns = outcome.runsBat + outcome.extras;
    const newTeamRuns = activeInn.runs + totalRuns;
    const newWickets = activeInn.wickets + (outcome.isWicket ? 1 : 0);
    const seq = this.db.getMaxSeq(matchId) + 1;

    const playerOut = outcome.isWicket
      ? outcome.wicketKind === 'run out' && Math.random() < 0.35
        ? sbBefore.nonStriker.name
        : sbBefore.striker.name
      : null;

    const draftBall = {
      matchId,
      seq,
      cycle,
      innings,
      over: overNumber,
      ballInOver,
      legalBallInOver,
      isLegal,
      batter: sbBefore.striker.name,
      nonStriker: sbBefore.nonStriker.name,
      bowler: sbBefore.currentBowler.name,
      runsBat: outcome.runsBat,
      extras: outcome.extras,
      extraType: outcome.extraType,
      totalRuns,
      isWicket: outcome.isWicket,
      wicketKind: outcome.wicketKind,
      playerOut,
      eventCode: outcome.eventCode,
      totalTeamRuns: newTeamRuns,
      totalWickets: newWickets,
      totalLegalBalls: newLegalBalls,
      overs: formatOvers(newLegalBalls),
    };

    draftBall.commentary = buildGroundedBallCommentary(draftBall);
    const insertedBall = this.db.insertBall(draftBall);

    // Recompute scoreboard after this ball
    const updatedCycleBalls = [...cycleBalls, insertedBall];
    const sbAfter = computeScoreboard({ ...match, current_cycle: cycle }, updatedCycleBalls);

    // Persist match status/result changes
    this.db.updateMatchState(matchId, {
      status: sbAfter.status,
      currentCycle: cycle,
      resultText: sbAfter.resultText,
    });

    // Determine if this over just finished (6th legal ball, all out, or match chase won)
    const innAfter = sbAfter.innings[innings - 1];
    const overEnded =
      (isLegal && legalBallInOver === 6) ||
      innAfter.isCompleted ||
      (innings === 2 && sbAfter.status === 'completed');

    let scoredPredictions = [];
    if (overEnded) {
      const overRuns = updatedCycleBalls
        .filter((b) => b.innings === innings && b.over === overNumber)
        .reduce((sum, b) => sum + b.totalRuns, 0);

      scoredPredictions = this.db.scoreOverPredictions({
        matchId,
        cycle,
        innings,
        over: overNumber,
        actualRuns: overRuns,
        scorer: scorePrediction,
      });
    }

    const inningsEnded =
      (innings === 1 && !sbBefore.innings[0].isCompleted && sbAfter.innings[0].isCompleted) ||
      (innings === 2 && sbBefore.status !== 'completed' && sbAfter.status === 'completed');

    // Broadcast ball IMMEDIATELY (never blocked by AI!)
    if (broadcast) {
      this.hub.broadcast(matchId, {
        type: 'ball',
        ...insertedBall,
        scoreboard: sbAfter,
      });

      if (scoredPredictions.length > 0) {
        const leaderboard = this.db.getLeaderboard(matchId);
        this.hub.broadcast(matchId, {
          type: 'leaderboard',
          matchId,
          scoredOver: { innings, over: overNumber },
          updates: scoredPredictions,
          leaderboard,
        });
      }
    }

    // Fire-and-forget AI commentary enrichment (only upgrades when external LLM responds)
    if (asyncAi && (config.ai.geminiKey || config.ai.groqKey || config.ai.openrouterKey || config.ai.openaiKey)) {
      generateBallCommentary(insertedBall)
        .then(({ commentary, provider }) => {
          if (commentary && commentary !== insertedBall.commentary && provider !== 'grounded-local') {
            this.db.updateBallCommentary(matchId, insertedBall.seq, commentary);
            if (broadcast) {
              this.hub.broadcast(matchId, {
                type: 'commentary',
                matchId,
                seq: insertedBall.seq,
                commentary,
                provider,
              });
            }
          }
        })
        .catch(() => {});
    }

    // Fire-and-forget AI innings summary with 3 highlights (G2)
    if (inningsEnded) {
      const saveAndBroadcast = (summary) => {
        if (!summary) return;
        const saved = this.db.saveInningsSummary({
          matchId,
          cycle,
          innings,
          team: innAfter.team,
          summaryText: summary.summaryText,
          highlights: summary.highlights,
        });
        if (broadcast) {
          this.hub.broadcast(matchId, {
            type: 'innings_summary',
            matchId,
            summary: saved,
          });
        }
      };

      if (asyncAi) {
        generateInningsSummary(sbAfter, innings).then(saveAndBroadcast).catch(() => {});
      }
    }

    return {
      ball: insertedBall,
      scoreboard: sbAfter,
      overEnded,
      inningsEnded,
      matchCompleted: sbAfter.status === 'completed',
      scoredPredictions,
    };
  }
}
