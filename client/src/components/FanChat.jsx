import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { api } from '../api.js';

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function FanChat({ matchId, messages, user, onRequireAuth, onMessageSent }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;

    setSending(true);
    setFeedback(null);
    try {
      const res = await api.sendChat(matchId, clean);
      setText('');
      onMessageSent(res.message);
    } catch (err) {
      if (err.status === 422) {
        setFeedback({
          type: 'error',
          text: `Blocked by AI Moderation: ${err.data?.reason || 'Please keep the chat respectful.'}`,
        });
      } else if (err.status === 429) {
        setFeedback({ type: 'error', text: err.message });
      } else {
        setFeedback({ type: 'error', text: err.message });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">
          <MessageSquare size={15} style={{ color: '#38bdf8' }} /> Fan Chat
        </h3>
        <span className="badge badge-cycle">5 msgs / 10s · AI moderated</span>
      </div>
      <div className="card-body">
        <div className="chat-messages" role="log" aria-live="polite" aria-label="Live fan chat">
          {messages.length === 0 ? (
            <div className="empty-state">
              No messages yet. Kick off the stadium banter!
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`chat-bubble ${user && m.userId === user.id ? 'mine' : ''}`}
              >
                <div className="chat-head">
                  <span className="chat-author">
                    {m.userName}
                    {m.userRole === 'admin' && (
                      <span className="badge badge-live" style={{ fontSize: 9 }}>Admin</span>
                    )}
                  </span>
                  <span className="chat-time">{formatTime(m.createdAt)}</span>
                </div>
                <div>{m.text}</div>
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>

        <form className="input-row" onSubmit={handleSubmit}>
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <input
            id="chat-input"
            type="text"
            className="text-input"
            maxLength={300}
            placeholder={user ? 'Cheer your team…' : 'Sign in to join fan chat…'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={sending}
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={sending}
            aria-label="Send chat message"
          >
            <Send size={15} />
          </button>
        </form>

        {feedback && (
          <div className={`feedback ${feedback.type}`} role="alert">
            <ShieldAlert size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
            {feedback.text}
          </div>
        )}
      </div>
    </div>
  );
}
