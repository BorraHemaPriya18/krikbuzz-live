import React, { useState } from 'react';
import { Trophy, Target, Lock, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';

const BUCKETS = [
  { value: '0-5', label: 'Tight Over' },
  { value: '6-10', label: 'Balanced' },
  { value: '11+', label: 'Big Over' },
];

export default function Predictions({
  matchId,
  scoreboard,
  user,
  onRequireAuth,
  myPredictions,
  onPredictionCreated,
  leaderboard,
}) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const nextOver = scoreboard?.nextPredictableOver;
  const currentInnings = scoreboard?.currentInnings || 1;
  const currentCycle = scoreboard?.cycle || 1;

  const existingForNext = nextOver
    ? myPredictions.find(
        (p) =>
          p.cycle === currentCycle &&
          p.innings === currentInnings &&
          p.over === nextOver
      )
    : null;

  const handleSubmit = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!nextOver) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.submitPrediction(matchId, {
        innings: currentInnings,
        over: nextOver,
        bucket: selectedBucket,
      });
      onPredictionCreated(res.prediction);
      setFeedback({
        type: 'success',
        text: `Locked in ${selectedBucket} runs for Innings ${currentInnings}, Over ${nextOver}!`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Target size={15} style={{ color: '#10b981' }} /> Over Runs Prediction
          </h3>
          <span className="badge badge-cycle">10 exact · 3 adjacent</span>
        </div>
        <div className="card-body">
          {!nextOver || scoreboard?.status === 'completed' ? (
            <div className="feedback info" style={{ marginTop: 0 }}>
              <Lock size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {scoreboard?.status === 'completed'
                ? 'Match completed. Predictions reopen when the next match cycle starts.'
                : 'Final over of this innings is underway — predictions locked until next innings.'}
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>
                  Predict Innings {currentInnings}, Over {nextOver}
                </span>
                <span className="badge badge-live">Open</span>
              </div>

              {existingForNext ? (
                <div className="feedback success">
                  <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                  You picked <strong>{existingForNext.bucket}</strong> runs for Over {nextOver}.
                  Scoring fires when the over finishes.
                </div>
              ) : (
                <>
                  <div className="bucket-grid" role="radiogroup" aria-label="Runs bucket prediction">
                    {BUCKETS.map((b) => (
                      <button
                        key={b.value}
                        type="button"
                        role="radio"
                        aria-checked={selectedBucket === b.value}
                        className={`bucket-btn ${selectedBucket === b.value ? 'selected' : ''}`}
                        onClick={() => setSelectedBucket(b.value)}
                      >
                        <span className="bucket-range mono">{b.value}</span>
                        <span className="bucket-label">{b.label}</span>
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: '100%' }}
                    onClick={handleSubmit}
                    disabled={submitting}
                  >
                    {!user
                      ? 'Sign in to Submit Prediction'
                      : submitting
                      ? 'Submitting…'
                      : `Lock ${selectedBucket} for Over ${nextOver}`}
                  </button>
                </>
              )}
            </>
          )}

          {feedback && (
            <div className={`feedback ${feedback.type}`} role="status">
              {feedback.text}
            </div>
          )}

          {user && myPredictions.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <h4 style={{ margin: '0 0 4px', fontSize: 11, textTransform: 'uppercase', color: '#94a3b8' }}>
                Your Predictions
              </h4>
              <div className="pred-list">
                {myPredictions.slice(0, 6).map((p) => (
                  <div className="pred-row" key={p.id}>
                    <span>
                      <strong>
                        Inn {p.innings} · Ov {p.over}
                      </strong>{' '}
                      <span className="match-chip-meta mono">(pick: {p.bucket})</span>
                    </span>
                    {p.scoredAt ? (
                      <span
                        className={`badge ${
                          p.points === 10
                            ? 'badge-live'
                            : p.points === 3
                            ? 'badge-cycle'
                            : ''
                        }`}
                        style={
                          p.points === 0
                            ? { background: 'rgba(244,63,94,0.15)', color: '#fda4af' }
                            : undefined
                        }
                      >
                        {p.actualRuns} runs · +{p.points} pts
                      </span>
                    ) : (
                      <span className="badge badge-cycle">Pending</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <Trophy size={15} style={{ color: '#f59e0b' }} /> Live Leaderboard
          </h3>
          <span className="badge badge-cycle mono">{leaderboard.length} fans</span>
        </div>
        <div className="card-body">
          {leaderboard.length === 0 ? (
            <div className="empty-state">
              No predictions scored yet. Pick the next over&apos;s runs bucket to claim #1!
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Fan</th>
                    <th className="num">Exact</th>
                    <th className="num">Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((row) => (
                    <tr
                      key={row.userId}
                      style={
                        user && row.userId === user.id
                          ? { background: 'rgba(16, 185, 129, 0.09)' }
                          : undefined
                      }
                    >
                      <td className="mono" style={{ fontWeight: 800, color: row.rank === 1 ? '#fcd34d' : undefined }}>
                        {row.rank}
                      </td>
                      <td>
                        <strong>{row.name}</strong>
                        <span className="sub-dismissal">
                          {row.predictionsCount} picks · {row.adjacentHits} adj
                        </span>
                      </td>
                      <td className="num">{row.exactHits}</td>
                      <td className="num" style={{ fontWeight: 900, color: '#34d399' }}>
                        {row.points}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
