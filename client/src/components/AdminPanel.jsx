import React, { useState } from 'react';
import { Shield, Play, Pause, RotateCcw, FastForward, PlusCircle } from 'lucide-react';
import { api } from '../api.js';

export default function AdminPanel({ matchId, onNotice }) {
  const [busy, setBusy] = useState(false);

  const runAction = async (payload, label) => {
    setBusy(true);
    try {
      await api.simulate(matchId, payload);
      onNotice?.(label);
    } catch (err) {
      onNotice?.(`Admin action failed: ${err.message}`, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-bar" aria-label="Admin simulation controls">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 800, color: '#c7d2fe' }}>
        <Shield size={15} /> Admin Controls · {matchId}
      </div>
      <div className="admin-actions">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={() => runAction({ action: 'step', count: 1 }, 'Bowled 1 ball')}
        >
          <PlusCircle size={13} /> +1 Ball
        </button>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          disabled={busy}
          onClick={() => runAction({ action: 'step', count: 6 }, 'Simulated 6 balls')}
        >
          <FastForward size={13} /> +6 Balls
        </button>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          disabled={busy}
          onClick={() => runAction({ action: 'pause' }, 'Simulator paused')}
        >
          <Pause size={13} /> Pause
        </button>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          disabled={busy}
          onClick={() => runAction({ action: 'resume' }, 'Simulator resumed')}
        >
          <Play size={13} /> Resume
        </button>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          disabled={busy}
          onClick={() => runAction({ action: 'reset' }, 'Started new match cycle')}
        >
          <RotateCcw size={13} /> New Cycle
        </button>
      </div>
    </div>
  );
}
