import React, { useEffect, useState } from 'react';
import { ClipboardList } from 'lucide-react';

export default function ScorecardTab({ scoreboard }) {
  const [viewInn, setViewInn] = useState(scoreboard?.currentInnings || 1);

  useEffect(() => {
    setViewInn(scoreboard?.currentInnings || 1);
  }, [scoreboard?.matchId, scoreboard?.cycle, scoreboard?.currentInnings]);

  if (!scoreboard) return <div className="skeleton" />;

  const innings = scoreboard.innings[viewInn - 1] || scoreboard.innings[0];

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">
          <ClipboardList size={15} style={{ color: 'var(--sky)' }} /> Full Scorecard
        </h3>
        <div style={{ display: 'flex', gap: 6 }}>
          {scoreboard.innings.map((inn) => (
            <button
              key={inn.innings}
              type="button"
              className={`btn btn-sm ${viewInn === inn.innings ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setViewInn(inn.innings)}
            >
              Inn {inn.innings} ({inn.runs}/{inn.wickets})
            </button>
          ))}
        </div>
      </div>

      <div className="card-body">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <strong>{innings.team}</strong>
            <span className="match-chip-meta" style={{ marginLeft: 8 }}>
              {innings.overs} ov · RR {innings.runRate}
            </span>
          </div>
          <span className="mono" style={{ fontWeight: 800, fontSize: 16 }}>
            {innings.runs}/{innings.wickets}
          </span>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Batter</th>
                <th className="num">R</th>
                <th className="num">B</th>
                <th className="num">4s</th>
                <th className="num">6s</th>
                <th className="num">SR</th>
              </tr>
            </thead>
            <tbody>
              {innings.batting.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    Innings has not started yet.
                  </td>
                </tr>
              ) : (
                innings.batting.map((bt) => (
                  <tr key={bt.name}>
                    <td>
                      <strong>{bt.name}</strong>
                      <span className="sub-dismissal">{bt.dismissal}</span>
                    </td>
                    <td className="num"><strong>{bt.runs}</strong></td>
                    <td className="num">{bt.balls}</td>
                    <td className="num">{bt.fours}</td>
                    <td className="num">{bt.sixes}</td>
                    <td className="num">{bt.strikeRate}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="helper-note" style={{ marginTop: 10, marginBottom: 14 }}>
          Extras: <strong>{innings.extras.total}</strong> (w {innings.extras.wides}, nb{' '}
          {innings.extras.noBalls}, b {innings.extras.byes}, lb {innings.extras.legByes})
        </div>

        <h4 className="section-subhead">
          Bowling — {innings.bowlingTeam}
        </h4>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Bowler</th>
                <th className="num">O</th>
                <th className="num">R</th>
                <th className="num">W</th>
                <th className="num">Econ</th>
                <th className="num">Dots</th>
              </tr>
            </thead>
            <tbody>
              {innings.bowling.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    No overs bowled yet.
                  </td>
                </tr>
              ) : (
                innings.bowling.map((bw) => (
                  <tr key={bw.name}>
                    <td><strong>{bw.name}</strong></td>
                    <td className="num">{bw.overs}</td>
                    <td className="num">{bw.runs}</td>
                    <td className="num"><strong>{bw.wickets}</strong></td>
                    <td className="num">{bw.economy}</td>
                    <td className="num">{bw.dots}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {innings.fallOfWickets.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <h4 className="section-subhead">
              Fall of Wickets
            </h4>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {innings.fallOfWickets.map((f) => (
                <span className="badge badge-cycle mono" key={f.wicket}>
                  {f.wicket}-{f.runs} ({f.batter}, {f.overs})
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
