import React from 'react';
import { Radio, Sparkles } from 'lucide-react';
import { getBallTone } from './Scoreboard.jsx';

export default function BallFeed({ balls, summaries = [] }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">
          <Radio size={15} style={{ color: 'var(--emerald)' }} /> Ball-by-Ball Commentary
        </h3>
        <span className="badge badge-cycle mono">{ordered.length} balls</span>
      </div>
      <div className="card-body">
        {summaries.length > 0 &&
          summaries.map((sum) => (
            <div className="summary-card" key={`${sum.cycle}-${sum.innings}`}>
              <h4>
                <Sparkles size={14} /> AI Innings {sum.innings} Summary — {sum.team}
              </h4>
              <p>{sum.summaryText}</p>
              <ul>
                {(sum.highlights || []).map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          ))}

        {ordered.length === 0 ? (
          <div className="empty-state">
            No deliveries bowled yet in this match. As soon as play starts, live AI commentary will stream here.
          </div>
        ) : (
          <div className="feed-list" role="log" aria-live="polite" aria-label="Ball by ball feed">
            {ordered.map((b) => {
              const tone = getBallTone(b.eventCode, b.isWicket);
              return (
                <article
                  key={b.seq}
                  className={`feed-item ${tone === 'wicket' ? 'wicket' : tone === 'six' ? 'six' : tone === 'four' ? 'four' : ''}`}
                >
                  <div className="feed-left">
                    <span className="feed-over mono">{b.overs}</span>
                    <span className={`ball-pill ${tone}`}>{b.eventCode}</span>
                  </div>
                  <div>
                    <div className="feed-meta">
                      <span>
                        {b.bowler} to {b.batter}
                      </span>
                      <span className="feed-seq mono">
                        {b.totalTeamRuns}/{b.totalWickets} · #{b.seq}
                      </span>
                    </div>
                    <div className="feed-commentary">{b.commentary}</div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
