import React from 'react';
import { Flame, MapPin } from 'lucide-react';

export function getBallTone(eventCode, isWicket) {
  if (isWicket || eventCode === 'W') return 'wicket';
  if (eventCode === '6') return 'six';
  if (eventCode === '4') return 'four';
  if (eventCode === 'Wd' || eventCode === 'Nb' || String(eventCode).includes('b')) return 'extra';
  if (eventCode === '0') return 'dot';
  return 'run';
}

export default function Scoreboard({ scoreboard, teamColors = {} }) {
  if (!scoreboard) return <div className="skeleton" aria-label="Loading scoreboard" />;

  const activeInn = scoreboard.innings?.[scoreboard.currentInnings - 1];
  const prevInn = scoreboard.currentInnings === 2 ? scoreboard.innings?.[0] : null;
  const overRuns = activeInn?.overRuns || [];
  const maxOverRun = Math.max(12, ...overRuns.map((o) => o.runs));
  const recent = (scoreboard.recentBalls || []).slice(-10);

  const battingColor =
    scoreboard.currentInnings === 1 ? teamColors.team1 || '#2563eb' : teamColors.team2 || '#e11d48';

  return (
    <section
      className="scoreboard-hero"
      aria-label="Live scoreboard"
      aria-live="polite"
    >
      <div className="sb-top">
        <div className="sb-match-meta">
          {scoreboard.status === 'completed' ? (
            <span className="badge badge-done">Final</span>
          ) : (
            <span className="badge badge-live">
              <span className="pulse-dot" /> Innings {scoreboard.currentInnings}
            </span>
          )}
          <span className="badge badge-cycle">{scoreboard.format}</span>
          {scoreboard.cycle > 1 && (
            <span className="badge badge-cycle">Cycle #{scoreboard.cycle}</span>
          )}
        </div>
        <div className="sb-match-meta">
          <MapPin size={13} />
          <span>{scoreboard.venue}</span>
        </div>
      </div>

      <div className="sb-main-row">
        <div>
          <div className="sb-team-line">
            <span className="team-dot" style={{ background: battingColor }} />
            <span className="sb-team-name">{scoreboard.battingTeam}</span>
            {prevInn && (
              <span className="match-chip-meta mono">
                (1st Inn: {prevInn.runs}/{prevInn.wickets} in {prevInn.overs})
              </span>
            )}
          </div>
          <div className="tabular">
            <span className="sb-score">
              {scoreboard.runs}/{scoreboard.wickets}
            </span>
            <span className="sb-overs">
              ({scoreboard.overs} / {scoreboard.oversPerInnings} ov)
            </span>
          </div>
        </div>

        <div className="sb-rates tabular">
          <div className="rate-box">
            <div className="rate-label">CRR</div>
            <div className="rate-val">{Number(scoreboard.runRate).toFixed(2)}</div>
          </div>
          {scoreboard.requiredRunRate !== null && scoreboard.status !== 'completed' && (
            <div className="rate-box">
              <div className="rate-label">RRR</div>
              <div className="rate-val" style={{ color: '#38bdf8' }}>
                {Number(scoreboard.requiredRunRate).toFixed(2)}
              </div>
            </div>
          )}
          {scoreboard.target !== null && (
            <div className="rate-box">
              <div className="rate-label">Target</div>
              <div className="rate-val" style={{ color: '#fcd34d' }}>
                {scoreboard.target}
              </div>
            </div>
          )}
        </div>
      </div>

      {scoreboard.resultText ? (
        <div className="sb-chase-bar result">{scoreboard.resultText}</div>
      ) : scoreboard.runsNeeded !== null ? (
        <div className="sb-chase-bar tabular">
          {scoreboard.battingTeamShort} needs <strong>{scoreboard.runsNeeded}</strong> run
          {scoreboard.runsNeeded === 1 ? '' : 's'} from <strong>{scoreboard.ballsRemaining}</strong>{' '}
          ball{scoreboard.ballsRemaining === 1 ? '' : 's'} to win
        </div>
      ) : (
        <div className="helper-note" style={{ marginTop: 8 }}>
          {scoreboard.tossText}
        </div>
      )}

      <div className="sb-crease">
        <div className="crease-box">
          <div className="crease-label">Striker</div>
          <div className="crease-name">
            <span>{scoreboard.striker?.name}*</span>
            <span className="mono">
              {scoreboard.striker?.runs ?? 0}({scoreboard.striker?.balls ?? 0})
            </span>
          </div>
          <div className="crease-stat tabular">
            {scoreboard.striker?.fours ?? 0}×4 · {scoreboard.striker?.sixes ?? 0}×6 · SR{' '}
            {scoreboard.striker?.strikeRate ?? 0}
          </div>
        </div>

        <div className="crease-box">
          <div className="crease-label">Non-Striker</div>
          <div className="crease-name">
            <span>{scoreboard.nonStriker?.name}</span>
            <span className="mono">
              {scoreboard.nonStriker?.runs ?? 0}({scoreboard.nonStriker?.balls ?? 0})
            </span>
          </div>
          <div className="crease-stat tabular">
            P&apos;ship: {scoreboard.partnership?.runs ?? 0} ({scoreboard.partnership?.balls ?? 0}b)
          </div>
        </div>

        <div className="crease-box">
          <div className="crease-label">Bowler</div>
          <div className="crease-name">
            <span>{scoreboard.currentBowler?.name}</span>
            <span className="mono">
              {scoreboard.currentBowler?.wickets ?? 0}/{scoreboard.currentBowler?.runs ?? 0}
            </span>
          </div>
          <div className="crease-stat tabular">
            {scoreboard.currentBowler?.overs ?? '0.0'} ov · Econ{' '}
            {scoreboard.currentBowler?.economy ?? 0}
          </div>
        </div>
      </div>

      <div className="this-over-row" aria-label="Recent deliveries">
        <span className="this-over-label">Recent</span>
        {recent.length === 0 ? (
          <span className="match-chip-meta">Waiting for first delivery…</span>
        ) : (
          recent.map((b, i) => (
            <span
              key={b.seq}
              className={`ball-pill ${getBallTone(b.eventCode, b.isWicket)} ${
                i === recent.length - 1 ? 'latest' : ''
              }`}
              title={`Seq #${b.seq} (${b.overs}): ${b.bowler} to ${b.batter}`}
            >
              {b.eventCode}
            </span>
          ))
        )}
      </div>

      {overRuns.length > 0 && (
        <div className="over-bars" aria-label="Runs per over chart">
          {overRuns.map((ov) => {
            const pct = Math.max(10, Math.round((ov.runs / maxOverRun) * 100));
            const cls = ov.runs >= 11 ? 'high' : ov.runs <= 5 ? 'low' : '';
            return (
              <div className="over-bar-col" key={ov.over} title={`Over ${ov.over}: ${ov.runs} runs, ${ov.wickets} wkts`}>
                <span className="over-bar-val mono">{ov.runs}</span>
                <div className={`over-bar-fill ${cls}`} style={{ height: `${pct}%` }} />
                <span className="over-bar-label">
                  O{ov.over}
                  {ov.wickets > 0 ? <Flame size={8} style={{ color: '#fb7185', marginLeft: 1 }} /> : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
