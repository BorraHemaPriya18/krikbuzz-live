import { config } from './config.js';
import { formatOvers, computeRunRate } from './cricket.js';

const FETCH_TIMEOUT_MS = 6500;

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function callLlm({ system, user, temperature = 0.2, maxTokens = 240 }) {
  const { geminiKey, geminiModel, groqKey, groqModel, openrouterKey, openrouterModel, openaiKey, openaiModel } =
    config.ai;

  // 1. Gemini REST API
  if (geminiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        geminiModel
      )}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return { text, provider: 'gemini' };
      }
    } catch {
      // fall through to next provider or local fallback
    }
  }

  // 2. OpenAI-compatible providers (Groq, OpenRouter, OpenAI)
  const compatProviders = [
    groqKey && {
      name: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: groqKey,
      model: groqModel,
    },
    openrouterKey && {
      name: 'openrouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      key: openrouterKey,
      model: openrouterModel,
    },
    openaiKey && {
      name: 'openai',
      url: 'https://api.openai.com/v1/chat/completions',
      key: openaiKey,
      model: openaiModel,
    },
  ].filter(Boolean);

  for (const p of compatProviders) {
    try {
      const res = await fetchWithTimeout(p.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${p.key}`,
        },
        body: JSON.stringify({
          model: p.model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return { text, provider: p.name };
      }
    } catch {
      // continue
    }
  }

  return null;
}

function deterministicPick(variants, seed) {
  return variants[Math.abs(seed) % variants.length];
}

export function buildGroundedBallCommentary(ball) {
  const score = `${ball.totalTeamRuns}/${ball.totalWickets} (${ball.overs})`;
  const seed = ball.seq + ball.totalTeamRuns + ball.over * 7;

  if (ball.isWicket) {
    const out = ball.playerOut || ball.batter;
    const how =
      ball.wicketKind === 'bowled'
        ? 'cleans up the stumps'
        : ball.wicketKind === 'lbw'
        ? 'traps him right in front, umpire raises the finger'
        : ball.wicketKind === 'stumped'
        ? 'draws him out and the keeper whips off the bails'
        : ball.wicketKind === 'run out'
        ? 'direct hit! Caught well short of the crease'
        : 'finds the fielder in the deep';
    return deterministicPick(
      [
        `WICKET! ${ball.bowler} strikes — ${how}, and ${out} departs! Score moves to ${score}.`,
        `OUT! Big breakthrough by ${ball.bowler} as ${out} walks back (${ball.wicketKind}). Total now ${score}.`,
        `Gone! ${ball.bowler} breaks the stand — ${out} is dismissed (${ball.wicketKind}). ${score}.`,
      ],
      seed
    );
  }

  if (ball.extraType === 'wide') {
    const extraTxt = ball.extras > 1 ? `${ball.extras} wides` : 'wide';
    return `Wide ball from ${ball.bowler} (${extraTxt}) — drifts down the line, extra run added. ${score}.`;
  }
  if (ball.extraType === 'noball') {
    const batNote = ball.runsBat > 0 ? ` and ${ball.batter} takes ${ball.runsBat} off the bat` : '';
    return `No-ball by ${ball.bowler}! Free hit coming up${batNote} (${ball.totalRuns} total). ${score}.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${ball.extras} ${ball.extraType === 'bye' ? 'bye' : 'leg-bye'}${ball.extras > 1 ? 's' : ''} off ${ball.bowler} — batters steal quick runs. ${score}.`;
  }

  if (ball.runsBat === 6) {
    return deterministicPick(
      [
        `SIX! ${ball.batter} launches ${ball.bowler} high over the rope for a maximum! ${score}.`,
        `MASSIVE SIX! ${ball.batter} connects cleanly off ${ball.bowler}, sailing into the stands. ${score}.`,
        `Six runs! Pure timing from ${ball.batter} taking ${ball.bowler} downtown. ${score}.`,
      ],
      seed
    );
  }

  if (ball.runsBat === 4) {
    return deterministicPick(
      [
        `FOUR! ${ball.batter} threads the gap off ${ball.bowler} to the boundary. ${score}.`,
        `Cracking FOUR! ${ball.batter} punishes ${ball.bowler} with a crisp boundary. ${score}.`,
        `Boundary! ${ball.batter} finds the rope past the infield off ${ball.bowler}. ${score}.`,
      ],
      seed
    );
  }

  if (ball.runsBat === 0) {
    return deterministicPick(
      [
        `Dot ball. ${ball.bowler} keeps it tight to ${ball.batter}, no run. ${score}.`,
        `Good delivery from ${ball.bowler}, defended solidly by ${ball.batter}. No run, ${score}.`,
        `Beat the bat! ${ball.bowler} builds pressure with a dot to ${ball.batter}. ${score}.`,
      ],
      seed
    );
  }

  if (ball.runsBat === 1) {
    return deterministicPick(
      [
        `Single taken. ${ball.batter} rotates strike off ${ball.bowler}. ${score}.`,
        `Worked into the gap by ${ball.batter} for 1 run off ${ball.bowler}. ${score}.`,
      ],
      seed
    );
  }

  return `${ball.batter} pushes ${ball.bowler} for ${ball.runsBat} runs with sharp running. ${score}.`;
}

export async function generateBallCommentary(ball) {
  const fallback = buildGroundedBallCommentary(ball);
  const llm = await callLlm({
    system:
      'You are a crisp, energetic live cricket commentator. Write EXACTLY ONE sentence (max 24 words) describing ONLY the ball data provided. NEVER invent shot locations, player ages, speeds, weather, crowds, or stats not in the JSON.',
    user: JSON.stringify({
      over: ball.overs,
      batter: ball.batter,
      bowler: ball.bowler,
      runsBat: ball.runsBat,
      extras: ball.extras,
      extraType: ball.extraType,
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketKind: ball.wicketKind,
      playerOut: ball.playerOut,
      scoreAfterBall: `${ball.totalTeamRuns}/${ball.totalWickets}`,
    }),
    temperature: 0.45,
    maxTokens: 60,
  });

  if (!llm) return { commentary: fallback, provider: 'grounded-local' };

  const allowedNums = collectNumbersFromObject({
    runsBat: ball.runsBat,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    totalTeamRuns: ball.totalTeamRuns,
    totalWickets: ball.totalWickets,
    overs: ball.overs,
    over: ball.over,
    legalBallInOver: ball.legalBallInOver,
  });
  if (!numbersAreGrounded(llm.text, allowedNums)) {
    return { commentary: fallback, provider: 'grounded-local-guard' };
  }
  return { commentary: llm.text.replace(/\s+/g, ' ').trim(), provider: llm.provider };
}

function collectNumbersFromObject(obj, set = new Set()) {
  if (obj === null || obj === undefined) return set;
  if (typeof obj === 'number' && Number.isFinite(obj)) {
    set.add(String(obj));
    set.add(String(Math.round(obj)));
    if (!Number.isInteger(obj)) {
      set.add(obj.toFixed(1));
      set.add(obj.toFixed(2));
    }
    return set;
  }
  if (typeof obj === 'string') {
    const matches = obj.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) set.add(m);
    }
    return set;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectNumbersFromObject(item, set);
    return set;
  }
  if (typeof obj === 'object') {
    for (const val of Object.values(obj)) collectNumbersFromObject(val, set);
  }
  return set;
}

export function numbersAreGrounded(text, allowedNumbers) {
  const found = text.match(/\b\d+(?:\.\d+)?\b/g) || [];
  for (const raw of found) {
    // Allow tiny ordinal/cardinal grammar numbers like "1", "2", "3" only if needed?
    // Keep it strict: allow 0, 1, 2, 3, 4, 6 only if present OR allow 1/2/3 when part of innings/top-3 phrasing.
    if (allowedNumbers.has(raw)) continue;
    // Allow numeric formatting match (e.g. "120.0" vs "120")
    const num = Number(raw);
    if (Number.isInteger(num) && allowedNumbers.has(String(num))) continue;
    return false;
  }
  return true;
}

function buildMatchFacts(scoreboard, balls) {
  const inn1 = scoreboard.innings[0];
  const inn2 = scoreboard.innings[1];
  const allBatters = [
    ...inn1.batting.map((b) => ({ ...b, team: inn1.team, innings: 1 })),
    ...inn2.batting.map((b) => ({ ...b, team: inn2.team, innings: 2 })),
  ];
  const allBowlers = [
    ...inn1.bowling.map((b) => ({ ...b, team: inn1.bowlingTeam, innings: 1 })),
    ...inn2.bowling.map((b) => ({ ...b, team: inn2.bowlingTeam, innings: 2 })),
  ];

  const sortedBatters = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const sortedBowlers = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const topScorer = sortedBatters[0] || null;
  const topWicketTaker = sortedBowlers[0] || null;

  const activeInn = scoreboard.currentInnings === 1 ? inn1 : inn2;
  const activeBatters = [...activeInn.batting].sort((a, b) => b.runs - a.runs);
  const lastBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const allOvers = [
    ...inn1.overRuns.map((o) => ({ ...o, innings: 1, team: inn1.team })),
    ...inn2.overRuns.map((o) => ({ ...o, innings: 2, team: inn2.team })),
  ];
  const highestOver = [...allOvers].sort((a, b) => b.runs - a.runs)[0] || null;

  return {
    title: scoreboard.title,
    venue: scoreboard.venue,
    tossText: scoreboard.tossText,
    status: scoreboard.status,
    resultText: scoreboard.resultText,
    currentInnings: scoreboard.currentInnings,
    battingTeam: scoreboard.battingTeam,
    bowlingTeam: scoreboard.bowlingTeam,
    score: `${scoreboard.runs}/${scoreboard.wickets}`,
    runs: scoreboard.runs,
    wickets: scoreboard.wickets,
    overs: scoreboard.overs,
    runRate: scoreboard.runRate,
    target: scoreboard.target,
    runsNeeded: scoreboard.runsNeeded,
    ballsRemaining: scoreboard.ballsRemaining,
    requiredRunRate: scoreboard.requiredRunRate,
    striker: scoreboard.striker,
    nonStriker: scoreboard.nonStriker,
    currentBowler: scoreboard.currentBowler,
    partnership: scoreboard.partnership,
    innings1: {
      team: inn1.team,
      runs: inn1.runs,
      wickets: inn1.wickets,
      overs: inn1.overs,
      runRate: inn1.runRate,
      fours: inn1.fours,
      sixes: inn1.sixes,
      dots: inn1.dots,
      extras: inn1.extras,
      overRuns: inn1.overRuns,
      fallOfWickets: inn1.fallOfWickets,
    },
    innings2: {
      team: inn2.team,
      runs: inn2.runs,
      wickets: inn2.wickets,
      overs: inn2.overs,
      runRate: inn2.runRate,
      fours: inn2.fours,
      sixes: inn2.sixes,
      dots: inn2.dots,
      extras: inn2.extras,
      overRuns: inn2.overRuns,
      fallOfWickets: inn2.fallOfWickets,
    },
    topScorer,
    topWicketTaker,
    batters: allBatters,
    bowlers: allBowlers,
    activeTopScorer: activeBatters[0] || null,
    totalFours: inn1.fours + inn2.fours,
    totalSixes: inn1.sixes + inn2.sixes,
    totalExtras: inn1.extras.total + inn2.extras.total,
    totalDots: inn1.dots + inn2.dots,
    totalBallsRecorded: balls.length,
    highestOver,
    lastBall: lastBall
      ? {
          seq: lastBall.seq,
          overs: lastBall.overs,
          batter: lastBall.batter,
          bowler: lastBall.bowler,
          totalRuns: lastBall.totalRuns,
          eventCode: lastBall.eventCode,
          isWicket: lastBall.isWicket,
          wicketKind: lastBall.wicketKind,
        }
      : null,
    oversPerInnings: scoreboard.oversPerInnings,
    allOvers,
  };
}

const OUT_OF_SCOPE_PATTERNS = [
  /\bweather\b|\brain\b|\bforecast\b|\btemperature\b|\bhumidity\b|\bwind\b/i,
  /\bumpire\b|\breferee\b|\bcoach\b|\bowner\b|\bselector\b/i,
  /\bsalary\b|\bnet worth\b|\bcontract\b|\bauction price\b|\bpaid\b|\bmoney\b/i,
  /\bage\b|\bbirthday\b|\bborn\b|\bwife\b|\bhusband\b|\bheight\b|\bweight\b|\bnationality\b/i,
  /\bcareer\b|\bworld cup\b|\bipl\b|\b202\d\b|\b201\d\b|\bhistory\b|\bhead to head\b|\blast year\b|\bprevious match\b/i,
  /\bwho will win\b|\bpredict\b|\bodds\b|\bbetting\b|\bfuture\b|\bwill .+ score\b/i,
  /\bpresident\b|\bcapital of\b|\brecipe\b|\bweather\b|\bstock\b|\bcrypto\b|\bcode\b|\bmovie\b|\bpolitics\b/i,
  /\bspeed\b|\bkmph\b|\bmph\b|\bball speed\b|\bpitch report\b|\bdews?\b/i,
];

function findPlayerMention(question, list) {
  const q = question.toLowerCase();
  // Exact full name or last name match (length >= 4)
  for (const p of list) {
    const full = p.name.toLowerCase();
    if (q.includes(full)) return p;
  }
  for (const p of list) {
    const parts = p.name.toLowerCase().split(/\s+/);
    const last = parts[parts.length - 1];
    const first = parts[0];
    if ((last && last.length >= 4 && new RegExp(`\\b${last}\\b`).test(q)) ||
        (first && first.length >= 4 && new RegExp(`\\b${first}\\b`).test(q))) {
      return p;
    }
  }
  return null;
}

function answerDeterministically(question, facts) {
  const q = question.toLowerCase().trim();

  if (OUT_OF_SCOPE_PATTERNS.some((re) => re.test(q))) {
    return {
      answer:
        "I can only answer questions from this match's stored ball-by-ball data. I don't have information on weather, officials, player biographies, salaries, historical records, or future predictions.",
      grounded: true,
      refused: true,
      sources: ['guardrail:out_of_scope'],
    };
  }

  if (facts.totalBallsRecorded === 0) {
    return {
      answer: `No balls have been bowled yet in ${facts.title}. Check back once play begins.`,
      grounded: true,
      refused: false,
      sources: ['scoreboard'],
    };
  }

  // Specific player lookup (batter or bowler)
  const matchedBatter = findPlayerMention(q, facts.batters);
  const matchedBowler = findPlayerMention(q, facts.bowlers);
  if (matchedBatter && /(run|score|bat|strike|four|six|ball|how is|how many|stats|doing)/.test(q)) {
    return {
      answer: `${matchedBatter.name} (${matchedBatter.team}, Innings ${matchedBatter.innings}) has scored ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours} fours, ${matchedBatter.sixes} sixes, SR ${matchedBatter.strikeRate}) — ${matchedBatter.dismissal}.`,
      grounded: true,
      refused: false,
      sources: [`innings_${matchedBatter.innings}_batting`],
    };
  }
  if (matchedBowler && /(wicket|bowl|econ|over|figure|concede|dot|stats)/.test(q)) {
    return {
      answer: `${matchedBowler.name} (${matchedBowler.team}, Innings ${matchedBowler.innings}) has figures of ${matchedBowler.wickets}/${matchedBowler.runs} in ${matchedBowler.overs} overs (economy ${matchedBowler.economy}, ${matchedBowler.dots} dots).`,
      grounded: true,
      refused: false,
      sources: [`innings_${matchedBowler.innings}_bowling`],
    };
  }
  if (matchedBatter || matchedBowler) {
    const parts = [];
    if (matchedBatter) {
      parts.push(
        `Batting: ${matchedBatter.runs} (${matchedBatter.balls}b, ${matchedBatter.fours}x4, ${matchedBatter.sixes}x6, SR ${matchedBatter.strikeRate}, ${matchedBatter.dismissal})`
      );
    }
    if (matchedBowler) {
      parts.push(
        `Bowling: ${matchedBowler.wickets}/${matchedBowler.runs} in ${matchedBowler.overs} overs (Econ ${matchedBowler.economy})`
      );
    }
    const name = matchedBatter ? matchedBatter.name : matchedBowler.name;
    return {
      answer: `${name} — ${parts.join(' | ')}.`,
      grounded: true,
      refused: false,
      sources: ['player_stats'],
    };
  }

  // Top scorer / highest run getter
  if (/(top scorer|most runs|highest scorer|leading scorer|leading run|best batter|best batsman|orange cap)/.test(q)) {
    const b = facts.topScorer;
    if (!b) {
      return {
        answer: 'No batters have recorded stats yet.',
        grounded: true,
        refused: false,
        sources: ['batting'],
      };
    }
    return {
      answer: `${b.name} (${b.team}) is the top scorer with ${b.runs} runs off ${b.balls} balls (${b.fours} fours, ${b.sixes} sixes, SR ${b.strikeRate}) — ${b.dismissal}.`,
      grounded: true,
      refused: false,
      sources: [`innings_${b.innings}_batting`],
    };
  }

  // Top wicket-taker / best bowler
  if (/(top wicket|most wickets|leading wicket|best bowler|highest wicket|purple cap|who took.*wicket)/.test(q)) {
    const bw = facts.topWicketTaker;
    if (!bw || bw.wickets === 0) {
      return {
        answer: 'No wickets have been credited to a bowler in the stored match data yet.',
        grounded: true,
        refused: false,
        sources: ['bowling'],
      };
    }
    return {
      answer: `${bw.name} (${bw.team}) is the leading wicket-taker with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runs} runs in ${bw.overs} overs (economy ${bw.economy}).`,
      grounded: true,
      refused: false,
      sources: [`innings_${bw.innings}_bowling`],
    };
  }

  // Target / chase / required run rate / need to win
  if (/(target|required|need to win|how many.*need|chase|rrr|remaining|left to win)/.test(q)) {
    if (facts.target === null) {
      return {
        answer: `The chase has not started yet. ${facts.battingTeam} is batting first at ${facts.score} in ${facts.overs} overs (CRR ${facts.runRate}).`,
        grounded: true,
        refused: false,
        sources: ['scoreboard'],
      };
    }
    if (facts.status === 'completed') {
      return {
        answer: `${facts.resultText}. Target was ${facts.target}.`,
        grounded: true,
        refused: false,
        sources: ['scoreboard'],
      };
    }
    return {
      answer: `${facts.battingTeam} needs ${facts.runsNeeded} more runs from ${facts.ballsRemaining} balls to reach the target of ${facts.target} (required run rate ${facts.requiredRunRate}). Currently ${facts.score} in ${facts.overs} overs.`,
      grounded: true,
      refused: false,
      sources: ['scoreboard', 'chase'],
    };
  }

  // Boundaries / sixes / fours
  if (/(sixes|how many 6|most 6|maximums)/.test(q)) {
    return {
      answer: `There have been ${facts.totalSixes} sixes in this match (${facts.innings1.team}: ${facts.innings1.sixes}, ${facts.innings2.team}: ${facts.innings2.sixes}).`,
      grounded: true,
      refused: false,
      sources: ['innings_stats'],
    };
  }
  if (/(fours|how many 4|boundar)/.test(q)) {
    return {
      answer: `Match boundaries: ${facts.totalFours} fours and ${facts.totalSixes} sixes (${facts.innings1.team}: ${facts.innings1.fours} fours, ${facts.innings1.sixes} sixes; ${facts.innings2.team}: ${facts.innings2.fours} fours, ${facts.innings2.sixes} sixes).`,
      grounded: true,
      refused: false,
      sources: ['innings_stats'],
    };
  }

  // Extras / wides / no-balls
  if (/(extra|wide|no-?ball|bye)/.test(q)) {
    const e1 = facts.innings1.extras;
    const e2 = facts.innings2.extras;
    return {
      answer: `Total extras: ${facts.totalExtras}. ${facts.innings1.team}: ${e1.total} (${e1.wides}w, ${e1.noBalls}nb, ${e1.byes}b, ${e1.legByes}lb). ${facts.innings2.team}: ${e2.total} (${e2.wides}w, ${e2.noBalls}nb, ${e2.byes}b, ${e2.legByes}lb).`,
      grounded: true,
      refused: false,
      sources: ['extras'],
    };
  }

  // Specific over lookup e.g. "over 2"
  const overMatch = q.match(/\bover\s*(\d+)\b/);
  if (overMatch) {
    const overNum = Number(overMatch[1]);
    const matching = facts.allOvers.filter((o) => o.over === overNum);
    if (matching.length === 0) {
      return {
        answer: `Over ${overNum} has not been bowled yet in the stored match data.`,
        grounded: true,
        refused: false,
        sources: ['over_by_over'],
      };
    }
    const summary = matching
      .map(
        (o) =>
          `Innings ${o.innings} (${o.team}) over ${o.over}: ${o.runs} run${o.runs === 1 ? '' : 's'}, ${o.wickets} wicket${o.wickets === 1 ? '' : 's'} by ${o.bowler} [${o.events.join(' ')}]`
      )
      .join(' | ');
    return {
      answer: summary,
      grounded: true,
      refused: false,
      sources: ['over_by_over'],
    };
  }

  // Highest scoring over
  if (/(highest over|biggest over|most expensive over|best over)/.test(q)) {
    const ho = facts.highestOver;
    if (!ho) {
      return { answer: 'No over data recorded yet.', grounded: true, refused: false, sources: ['over_by_over'] };
    }
    return {
      answer: `The biggest over so far is Innings ${ho.innings} (${ho.team}) over ${ho.over}: ${ho.runs} runs and ${ho.wickets} wicket${ho.wickets === 1 ? '' : 's'} bowled by ${ho.bowler} [${ho.events.join(' ')}].`,
      grounded: true,
      refused: false,
      sources: ['over_by_over'],
    };
  }

  // Partnership
  if (/(partnership|stand|at the crease|batting now|who is batting)/.test(q)) {
    return {
      answer: `At the crease for ${facts.battingTeam}: ${facts.striker.name}* (${facts.striker.runs} off ${facts.striker.balls}) and ${facts.nonStriker.name} (${facts.nonStriker.runs} off ${facts.nonStriker.balls}). Current partnership: ${facts.partnership.runs} runs from ${facts.partnership.balls} legal balls. Bowling: ${facts.currentBowler.name} (${facts.currentBowler.wickets}/${facts.currentBowler.runs} in ${facts.currentBowler.overs}).`,
      grounded: true,
      refused: false,
      sources: ['crease'],
    };
  }

  // Fall of wickets
  if (/(fall of wicket|fow|who got out|dismissed)/.test(q)) {
    const inn = facts.currentInnings === 1 ? facts.innings1 : facts.innings2;
    if (inn.fallOfWickets.length === 0) {
      return {
        answer: `No wickets have fallen yet in ${inn.team}'s innings.`,
        grounded: true,
        refused: false,
        sources: ['fall_of_wickets'],
      };
    }
    const list = inn.fallOfWickets
      .map((f) => `${f.wicket}-${f.runs} (${f.batter}, ${f.overs})`)
      .join(', ');
    return {
      answer: `Fall of wickets for ${inn.team}: ${list}.`,
      grounded: true,
      refused: false,
      sources: ['fall_of_wickets'],
    };
  }

  // Last ball
  if (/(last ball|previous ball|latest ball|recent ball|what just happened)/.test(q)) {
    const lb = facts.lastBall;
    return {
      answer: `Latest delivery (${lb.overs}, seq #${lb.seq}): ${lb.bowler} to ${lb.batter} — ${
        lb.isWicket ? `WICKET (${lb.wicketKind})` : `${lb.totalRuns} run${lb.totalRuns === 1 ? '' : 's'} [${lb.eventCode}]`
      }. Score: ${facts.score}.`,
      grounded: true,
      refused: false,
      sources: ['last_ball'],
    };
  }

  // Toss / venue
  if (/(venue|stadium|where|toss|who won the toss)/.test(q)) {
    return {
      answer: `${facts.title} is at ${facts.venue}. ${facts.tossText}.`,
      grounded: true,
      refused: false,
      sources: ['match_metadata'],
    };
  }

  // Run rate
  if (/(run rate|crr|scoring rate)/.test(q)) {
    const extra = facts.requiredRunRate !== null ? ` Required run rate is ${facts.requiredRunRate}.` : '';
    return {
      answer: `${facts.battingTeam}'s current run rate is ${facts.runRate} (${facts.score} in ${facts.overs} overs).${extra}`,
      grounded: true,
      refused: false,
      sources: ['scoreboard'],
    };
  }

  // Score / summary / status
  if (/(score|summary|status|who is winning|how is the match|what'?s happening|update)/.test(q)) {
    const res = facts.resultText ? ` Result: ${facts.resultText}.` : '';
    const chase =
      facts.runsNeeded !== null
        ? ` Need ${facts.runsNeeded} off ${facts.ballsRemaining} balls (target ${facts.target}, RRR ${facts.requiredRunRate}).`
        : '';
    return {
      answer: `${facts.title}: ${facts.battingTeam} ${facts.score} in ${facts.overs} overs (CRR ${facts.runRate}).${chase}${res} Top scorer: ${facts.topScorer?.name || 'N/A'} (${facts.topScorer?.runs ?? 0}).`,
      grounded: true,
      refused: false,
      sources: ['scoreboard', 'innings_stats'],
    };
  }

  // If question asks about something completely unrelated or unrecognized
  if (!/(cricket|match|team|bat|bowl|ball|over|run|wicket|player|win|score|dot|six|four|mum|blr|ind|aus|innings)/.test(q)) {
    return {
      answer:
        "I can only answer questions backed by this match's stored ball-by-ball data (scores, batters, bowlers, overs, wickets, extras, target, or fall of wickets). Try asking 'Who is the top scorer?' or 'What is the run rate?'",
      grounded: true,
      refused: true,
      sources: ['guardrail:unknown_topic'],
    };
  }

  // Generic grounded match snapshot for broad cricket queries
  return {
    answer: `From stored match data (${facts.totalBallsRecorded} balls): ${facts.battingTeam} is ${facts.score} in ${facts.overs} overs (CRR ${facts.runRate}). Top scorer: ${facts.topScorer?.name} (${facts.topScorer?.runs} off ${facts.topScorer?.balls}). Top wicket-taker: ${facts.topWicketTaker?.name} (${facts.topWicketTaker?.wickets}/${facts.topWicketTaker?.runs}).`,
    grounded: true,
    refused: false,
    sources: ['scoreboard'],
  };
}

export async function answerMatchQuestion(question, scoreboard, balls) {
  const cleanQ = String(question || '').trim();
  if (!cleanQ) {
    return {
      answer: 'Please ask a question about the match.',
      grounded: true,
      refused: true,
      provider: 'validation',
      sources: [],
    };
  }

  const facts = buildMatchFacts(scoreboard, balls);
  const local = answerDeterministically(cleanQ, facts);

  // Always refuse out-of-scope immediately without even spending an LLM call
  if (local.refused) {
    return { ...local, provider: 'grounded-guardrail' };
  }

  // If an LLM provider is configured, try grounded synthesis with strict numeric verification
  const llm = await callLlm({
    system: [
      'You are Krikbuzz Live Match Analyst.',
      'Answer the fan question ONLY using the JSON match data provided below.',
      'STRICT RULES:',
      '1. NEVER invent, estimate, or round any number that is not explicitly present in the JSON.',
      '2. If the JSON does not contain the answer, reply clearly that the stored match data does not have that information.',
      '3. Keep the answer concise (1-3 sentences), accurate, and factual.',
    ].join('\n'),
    user: JSON.stringify({ question: cleanQ, matchData: facts }),
    temperature: 0.1,
    maxTokens: 160,
  });

  if (!llm) {
    return { ...local, provider: 'grounded-local' };
  }

  const allowedNums = collectNumbersFromObject(facts);
  if (!numbersAreGrounded(llm.text, allowedNums)) {
    return {
      ...local,
      provider: 'grounded-local-guard',
      note: 'LLM response rejected by numeric grounding check; served verified database answer.',
    };
  }

  return {
    answer: llm.text,
    grounded: true,
    refused: false,
    provider: llm.provider,
    sources: local.sources,
  };
}

export async function generateInningsSummary(scoreboard, inningsNum) {
  const inn = scoreboard.innings[inningsNum - 1];
  if (!inn) return null;

  const topBat = [...inn.batting].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowl = [...inn.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const bigOver = [...inn.overRuns].sort((a, b) => b.runs - a.runs)[0];

  const fallbackSummary = `${inn.team} finished Innings ${inningsNum} on ${inn.runs}/${inn.wickets} in ${inn.overs} overs (RR ${inn.runRate}).`;
  const highlights = [
    topBat
      ? `Top knock: ${topBat.name} scored ${topBat.runs} (${topBat.balls}b, ${topBat.fours}x4, ${topBat.sixes}x6, SR ${topBat.strikeRate}).`
      : `Team scored ${inn.runs} with ${inn.fours} fours and ${inn.sixes} sixes.`,
    topBowl
      ? `Best bowling: ${topBowl.name} returned ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs (Econ ${topBowl.economy}).`
      : `Extras conceded: ${inn.extras.total}.`,
    bigOver
      ? `Biggest over: Over ${bigOver.over} yielded ${bigOver.runs} runs and ${bigOver.wickets} wicket${bigOver.wickets === 1 ? '' : 's'} [${bigOver.events.join(' ')}].`
      : `Run rate settled at ${inn.runRate} across ${inn.overs} overs.`,
  ];

  const llm = await callLlm({
    system:
      'Summarize the completed cricket innings using ONLY the JSON data. Return STRICT JSON: {"summary":"one sentence","highlights":["h1","h2","h3"]}. Do not invent numbers.',
    user: JSON.stringify({
      innings: inningsNum,
      team: inn.team,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      fours: inn.fours,
      sixes: inn.sixes,
      extras: inn.extras.total,
      topBatter: topBat,
      topBowler: topBowl,
      biggestOver: bigOver,
    }),
    temperature: 0.25,
    maxTokens: 200,
  });

  if (llm) {
    try {
      const jsonMatch = llm.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (
          typeof parsed.summary === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3
        ) {
          const allowed = collectNumbersFromObject({ inn, topBat, topBowl, bigOver, inningsNum });
          const combined = `${parsed.summary} ${parsed.highlights.join(' ')}`;
          if (numbersAreGrounded(combined, allowed)) {
            return {
              summaryText: parsed.summary.trim(),
              highlights: parsed.highlights.map((h) => String(h).trim()),
              provider: llm.provider,
            };
          }
        }
      }
    } catch {
      // fall through
    }
  }

  return {
    summaryText: fallbackSummary,
    highlights,
    provider: 'grounded-local',
  };
}
