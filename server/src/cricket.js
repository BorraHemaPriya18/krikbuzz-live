export const BUCKETS = ['0-5', '6-10', '11+'];

export function isValidBucket(bucket) {
  return BUCKETS.includes(bucket);
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  const predIdx = BUCKETS.indexOf(predictedBucket);
  const actIdx = BUCKETS.indexOf(actualBucket);
  if (predIdx === -1) return { points: 0, actualBucket, outcome: 'invalid' };
  const diff = Math.abs(predIdx - actIdx);
  if (diff === 0) return { points: 10, actualBucket, outcome: 'exact' };
  if (diff === 1) return { points: 3, actualBucket, outcome: 'adjacent' };
  return { points: 0, actualBucket, outcome: 'miss' };
}

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  const overs = Math.floor(safe / 6);
  const balls = safe % 6;
  return `${overs}.${balls}`;
}

export function computeRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function computeStrikeRate(runs, balls) {
  if (!balls || balls <= 0) return 0;
  return Number(((runs * 100) / balls).toFixed(1));
}

export function normalizeBallRow(row) {
  if (!row) return null;
  const overNumber = row.over_number ?? row.over ?? 1;
  const legalBallInOver =
    row.legal_ball_in_over ?? row.legalBallInOver ?? row.ball_in_over ?? row.ballInOver ?? 0;
  const isLegal = row.is_legal !== undefined ? Boolean(row.is_legal) : Boolean(row.isLegal);
  const totalLegalBalls = Number(row.total_legal_balls ?? row.totalLegalBalls ?? 0);
  const overDisplay = row.overs_display || row.overs || formatOvers(totalLegalBalls);
  return {
    id: row.id,
    matchId: row.match_id ?? row.matchId,
    seq: Number(row.seq),
    cycle: Number(row.cycle ?? 1),
    innings: Number(row.innings),
    over: Number(overNumber),
    overLabel: `${overNumber - 1}.${legalBallInOver}`,
    ballInOver: Number(row.ball_in_over ?? row.ballInOver ?? 1),
    legalBallInOver: Number(legalBallInOver),
    isLegal,
    batter: row.batter,
    nonStriker: row.non_striker ?? row.nonStriker,
    bowler: row.bowler,
    runsBat: Number(row.runs_bat ?? row.runsBat ?? 0),
    extras: Number(row.extras ?? 0),
    extraType: row.extra_type ?? row.extraType ?? null,
    totalRuns: Number(row.total_runs ?? row.totalRuns ?? 0),
    isWicket: row.is_wicket !== undefined ? Boolean(row.is_wicket) : Boolean(row.isWicket),
    wicketKind: row.wicket_kind ?? row.wicketKind ?? null,
    playerOut: row.player_out ?? row.playerOut ?? null,
    commentary: row.commentary ?? null,
    eventCode: row.event_code ?? row.eventCode ?? '0',
    totalTeamRuns: Number(row.total_team_runs ?? row.totalTeamRuns ?? 0),
    totalWickets: Number(row.total_wickets ?? row.totalWickets ?? 0),
    totalLegalBalls,
    overs: overDisplay,
    createdAt: row.created_at ?? row.createdAt,
  };
}

function buildInningsStats(inningsNum, battingTeam, bowlingTeam, balls, oversPerInnings) {
  const maxLegalBalls = oversPerInnings * 6;
  const batterMap = new Map();
  const bowlerMap = new Map();
  const overMap = new Map();
  const fallOfWickets = [];

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dots = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  const ensureBatter = (name) => {
    if (!batterMap.has(name)) {
      batterMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: 'not out',
      });
    }
    return batterMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!bowlerMap.has(name)) {
      bowlerMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        dots: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      });
    }
    return bowlerMap.get(name);
  };

  for (const b of balls) {
    runs += b.totalRuns;
    if (b.isLegal) legalBalls += 1;
    if (b.isWicket) wickets += 1;

    if (b.extras > 0) {
      extras.total += b.extras;
      if (b.extraType === 'wide') extras.wides += b.extras;
      else if (b.extraType === 'noball') extras.noBalls += b.extras;
      else if (b.extraType === 'bye') extras.byes += b.extras;
      else if (b.extraType === 'legbye') extras.legByes += b.extras;
    }

    const batter = ensureBatter(b.batter);
    if (b.nonStriker) ensureBatter(b.nonStriker);
    // Wides do not count as a ball faced by the batter; no-balls do count as ball faced
    if (b.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += b.runsBat;
    if (b.runsBat === 4) {
      batter.fours += 1;
      fours += 1;
    } else if (b.runsBat === 6) {
      batter.sixes += 1;
      sixes += 1;
    }
    if (b.isLegal && b.totalRuns === 0 && !b.isWicket) {
      dots += 1;
    }

    const bowler = ensureBowler(b.bowler);
    if (b.isLegal) bowler.legalBalls += 1;
    if (b.extraType === 'wide') bowler.wides += 1;
    if (b.extraType === 'noball') bowler.noBalls += 1;
    // Byes & leg-byes are not charged to bowler
    if (b.extraType !== 'bye' && b.extraType !== 'legbye') {
      bowler.runs += b.totalRuns;
    }
    if (b.isLegal && b.totalRuns === 0) bowler.dots += 1;
    if (b.isWicket && b.wicketKind !== 'run out') {
      bowler.wickets += 1;
    }

    if (b.isWicket) {
      const dismissedName = b.playerOut || b.batter;
      const outBatter = ensureBatter(dismissedName);
      outBatter.isOut = true;
      outBatter.dismissal =
        b.wicketKind === 'run out'
          ? 'run out'
          : b.wicketKind === 'caught'
          ? `c & b ${b.bowler}`
          : b.wicketKind === 'lbw'
          ? `lbw b ${b.bowler}`
          : b.wicketKind === 'stumped'
          ? `st b ${b.bowler}`
          : `b ${b.bowler}`;
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: formatOvers(legalBalls),
        batter: dismissedName,
        bowler: b.bowler,
        kind: b.wicketKind || 'out',
      });
    }

    if (!overMap.has(b.over)) {
      overMap.set(b.over, {
        over: b.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        completed: false,
        bucket: null,
        bowler: b.bowler,
        events: [],
      });
    }
    const ov = overMap.get(b.over);
    ov.runs += b.totalRuns;
    if (b.isWicket) ov.wickets += 1;
    if (b.isLegal) ov.legalBalls += 1;
    ov.events.push(b.eventCode);
    if (ov.legalBalls >= 6) {
      ov.completed = true;
      ov.bucket = getBucketForRuns(ov.runs);
    }
  }

  const batting = Array.from(batterMap.values()).map((bt) => ({
    ...bt,
    strikeRate: computeStrikeRate(bt.runs, bt.balls),
  }));

  const bowling = Array.from(bowlerMap.values()).map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: computeRunRate(bw.runs, bw.legalBalls),
  }));

  const isAllOut = wickets >= 10;
  const isOversComplete = legalBalls >= maxLegalBalls;
  const isCompleted = isAllOut || isOversComplete;

  const overRuns = Array.from(overMap.values())
    .sort((a, b) => a.over - b.over)
    .map((ov) => {
      if (isCompleted && !ov.completed && ov.over === Math.max(...overMap.keys())) {
        return { ...ov, completed: true, bucket: getBucketForRuns(ov.runs) };
      }
      return ov;
    });

  // Compute current partnership runs since last wicket
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  for (let i = balls.length - 1; i >= 0; i -= 1) {
    if (balls[i].isWicket) break;
    partnershipRuns += balls[i].totalRuns;
    if (balls[i].isLegal) partnershipBalls += 1;
  }

  return {
    innings: inningsNum,
    team: battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    totalBalls: balls.length,
    overs: formatOvers(legalBalls),
    maxOvers: oversPerInnings,
    runRate: computeRunRate(runs, legalBalls),
    extras,
    fours,
    sixes,
    dots,
    isAllOut,
    isOversComplete,
    isCompleted,
    batting,
    bowling,
    overRuns,
    fallOfWickets,
    partnership: { runs: partnershipRuns, balls: partnershipBalls },
  };
}

export function getNextCrease(inningsPlayers, bowlingPlayers, inningsBalls, oversPerInnings = 6) {
  const dismissed = new Set();
  const battersSeen = [];
  let striker = inningsPlayers[0];
  let nonStriker = inningsPlayers[1];
  battersSeen.push(striker, nonStriker);
  let nextIdx = 2;

  for (const b of inningsBalls) {
    // Sync striker/nonStriker from recorded ball
    striker = b.batter;
    nonStriker = b.nonStriker;
    if (!battersSeen.includes(striker)) battersSeen.push(striker);
    if (!battersSeen.includes(nonStriker)) battersSeen.push(nonStriker);

    if (b.isWicket) {
      const out = b.playerOut || b.batter;
      dismissed.add(out);
      while (nextIdx < inningsPlayers.length && (dismissed.has(inningsPlayers[nextIdx]) || inningsPlayers[nextIdx] === nonStriker || inningsPlayers[nextIdx] === striker)) {
        nextIdx += 1;
      }
      const incoming = inningsPlayers[nextIdx] || null;
      if (incoming) {
        battersSeen.push(incoming);
        nextIdx += 1;
        if (out === striker) striker = incoming;
        else nonStriker = incoming;
      }
    }

    // Rotate strike on odd runs (bat runs + bye/legbye runs, or odd wide extras minus 1)
    const ranRuns = b.extraType === 'wide' ? Math.max(0, b.extras - 1) : b.runsBat + (b.extraType === 'bye' || b.extraType === 'legbye' ? b.extras : 0);
    if (ranRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }

    // Rotate strike at end of over (6th legal ball)
    if (b.isLegal && b.legalBallInOver === 6) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const legalBalls = inningsBalls.filter((b) => b.isLegal).length;
  const completedOvers = Math.floor(legalBalls / 6);
  const currentOver = Math.min(oversPerInnings, completedOvers + 1);
  // Rotate bowlers from the end of the bowling lineup
  const bowlerPool = bowlingPlayers.slice(5).concat(bowlingPlayers.slice(0, 5));
  const lastBall = inningsBalls[inningsBalls.length - 1];
  const bowler =
    lastBall && !(lastBall.isLegal && lastBall.legalBallInOver === 6)
      ? lastBall.bowler
      : bowlerPool[(currentOver - 1) % bowlerPool.length];

  return {
    striker: striker || inningsPlayers[0],
    nonStriker: nonStriker || inningsPlayers[1],
    bowler,
    legalBalls,
    completedOvers,
    currentOver,
  };
}

export function computeScoreboard(match, rawBalls) {
  const balls = rawBalls.map(normalizeBallRow).sort((a, b) => a.seq - b.seq);
  const oversPerInnings = Number(match.overs_per_innings ?? match.oversPerInnings ?? 6);
  const maxLegalBalls = oversPerInnings * 6;
  const team1 = match.team1_name ?? match.team1Name;
  const team2 = match.team2_name ?? match.team2Name;
  const team1Short = match.team1_short ?? match.team1Short;
  const team2Short = match.team2_short ?? match.team2Short;

  const inn1Balls = balls.filter((b) => b.innings === 1);
  const inn2Balls = balls.filter((b) => b.innings === 2);

  const inn1 = buildInningsStats(1, team1, team2, inn1Balls, oversPerInnings);
  const inn2 = buildInningsStats(2, team2, team1, inn2Balls, oversPerInnings);

  const target = inn1.isCompleted ? inn1.runs + 1 : null;
  const isChaseWon = target !== null && inn2.runs >= target;
  const isMatchComplete = isChaseWon || inn2.isCompleted;

  let currentInnings = 1;
  if (inn1.isCompleted) {
    currentInnings = 2;
  }

  let status = 'live';
  let resultText = match.result_text || null;
  if (isMatchComplete) {
    status = 'completed';
    if (isChaseWon) {
      const wicketsLeft = 10 - inn2.wickets;
      const ballsLeft = maxLegalBalls - inn2.legalBalls;
      resultText = `${team2Short} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'} (${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left)`;
    } else if (inn2.runs === inn1.runs) {
      resultText = `Match tied! Both teams scored ${inn1.runs}`;
    } else {
      const margin = inn1.runs - inn2.runs;
      resultText = `${team1Short} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  } else {
    resultText = null;
  }

  const active = currentInnings === 1 ? inn1 : inn2;
  const activeBalls = currentInnings === 1 ? inn1Balls : inn2Balls;

  const team1Players = Array.isArray(match.team1Players) ? match.team1Players : JSON.parse(match.team1_players_json || '[]');
  const team2Players = Array.isArray(match.team2Players) ? match.team2Players : JSON.parse(match.team2_players_json || '[]');

  const crease = getNextCrease(
    currentInnings === 1 ? team1Players : team2Players,
    currentInnings === 1 ? team2Players : team1Players,
    activeBalls,
    oversPerInnings
  );

  // Determine which overs are started/locked in current innings
  const startedOversInCurrent = new Set(activeBalls.map((b) => b.over));
  let nextPredictableOver = null;
  if (!isMatchComplete) {
    for (let ov = 1; ov <= oversPerInnings; ov += 1) {
      if (!startedOversInCurrent.has(ov)) {
        nextPredictableOver = ov;
        break;
      }
    }
  }

  const runsNeeded = target !== null && !isMatchComplete ? Math.max(0, target - inn2.runs) : null;
  const ballsRemaining = target !== null && !isMatchComplete ? Math.max(0, maxLegalBalls - inn2.legalBalls) : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining > 0 ? computeRunRate(runsNeeded, ballsRemaining) : null;

  const strikerStats = active.batting.find((b) => b.name === crease.striker) || {
    name: crease.striker,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0,
  };
  const nonStrikerStats = active.batting.find((b) => b.name === crease.nonStriker) || {
    name: crease.nonStriker,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0,
  };
  const bowlerStats = active.bowling.find((b) => b.name === crease.bowler) || {
    name: crease.bowler,
    overs: '0.0',
    runs: 0,
    wickets: 0,
    economy: 0,
    dots: 0,
  };

  const recentBalls = activeBalls.slice(-12);
  const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;

  return {
    matchId: match.id,
    title: match.title,
    venue: match.venue,
    format: match.format,
    oversPerInnings,
    cycle: Number(match.current_cycle ?? match.cycle ?? 1),
    status,
    currentInnings,
    completedOvers: crease.completedOvers,
    currentOver: crease.currentOver,
    nextPredictableOver,
    startedOvers: Array.from(startedOversInCurrent).sort((a, b) => a - b),
    runs: active.runs,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    battingTeam: active.team,
    battingTeamShort: currentInnings === 1 ? team1Short : team2Short,
    bowlingTeam: active.bowlingTeam,
    bowlingTeamShort: currentInnings === 1 ? team2Short : team1Short,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    resultText,
    tossText: match.toss_text ?? match.tossText ?? '',
    striker: strikerStats,
    nonStriker: nonStrikerStats,
    currentBowler: bowlerStats,
    partnership: active.partnership,
    recentBalls,
    lastSeq,
    innings: [inn1, inn2],
  };
}

export function isOverLocked(scoreboard, innings, over) {
  if (!scoreboard) return { locked: true, reason: 'Match unavailable' };
  const innNum = Number(innings);
  const overNum = Number(over);
  if (!Number.isInteger(innNum) || (innNum !== 1 && innNum !== 2)) {
    return { locked: true, reason: 'Innings must be 1 or 2' };
  }
  if (!Number.isInteger(overNum) || overNum < 1 || overNum > scoreboard.oversPerInnings) {
    return { locked: true, reason: `Over must be between 1 and ${scoreboard.oversPerInnings}` };
  }
  if (scoreboard.status === 'completed') {
    return { locked: true, reason: 'Match is completed' };
  }
  if (innNum < scoreboard.currentInnings) {
    return { locked: true, reason: `Innings ${innNum} is already complete` };
  }
  if (innNum === scoreboard.currentInnings && scoreboard.startedOvers.includes(overNum)) {
    return { locked: true, reason: `Over ${overNum} has already started and is locked` };
  }
  return { locked: false, reason: null };
}
