import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, Mic, MicOff, Volume2, VolumeX, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';

const QUICK_PROMPTS = [
  'Who is the top scorer?',
  'Who is the top wicket-taker?',
  'What is the required run rate?',
  'How many sixes and fours?',
  'What happened on the last ball?',
  'What is the weather tomorrow?',
];

export default function AskMatch({ matchId }) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [history, setHistory] = useState([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Ask anything backed by this match’s live ball-by-ball data — batters, bowlers, overs, target, extras, or fall of wickets. I never invent numbers.',
      provider: 'grounded',
      sources: ['live_db'],
      refused: false,
    },
  ]);

  const recognitionRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [history.length]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort?.();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);

  const speak = (text) => {
    if (!speakReplies || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  const ask = async (rawQ) => {
    const q = String(rawQ || '').trim();
    if (!q || asking) return;
    setAsking(true);
    setVoiceError('');
    setQuestion('');

    const userMsg = { id: `u-${Date.now()}`, role: 'user', text: q };
    setHistory((prev) => [...prev, userMsg]);

    try {
      const res = await api.askMatch(matchId, q);
      setHistory((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.answer,
          provider: res.provider,
          sources: res.sources || [],
          refused: Boolean(res.refused),
        },
      ]);
      speak(res.answer);
    } catch (err) {
      setHistory((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Could not reach match analyst: ${err.message}`,
          refused: true,
          sources: [],
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const toggleVoice = () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    setVoiceError('');
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalTranscript = '';
    rec.onstart = () => setListening(true);
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += chunk;
        else interim += chunk;
      }
      setQuestion((finalTranscript || interim).trim());
    };
    rec.onerror = (event) => {
      setListening(false);
      setVoiceError(`Voice error: ${event.error}`);
    };
    rec.onend = () => {
      setListening(false);
      const q = finalTranscript.trim();
      if (q) ask(q);
    };

    recognitionRef.current = rec;
    rec.start();
  };

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">
          <Sparkles size={15} style={{ color: 'var(--sky)' }} /> Ask the Match
        </h3>
        <button
          type="button"
          className={`icon-btn ${speakReplies ? 'active' : ''}`}
          onClick={() => setSpeakReplies((v) => !v)}
          aria-label={speakReplies ? 'Mute spoken answers' : 'Read answers aloud'}
          title={speakReplies ? 'Read aloud ON' : 'Read aloud OFF'}
        >
          {speakReplies ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
      </div>
      <div className="card-body">
        <div className="prompt-chips">
          {QUICK_PROMPTS.map((p) => (
            <button
              key={p}
              type="button"
              className="chip-btn"
              onClick={() => ask(p)}
              disabled={asking}
            >
              {p}
            </button>
          ))}
        </div>

        <div className="chat-messages" role="log" aria-live="polite" aria-label="Ask the match answers">
          {history.map((item) => (
            <div
              key={item.id}
              className={`chat-bubble ${
                item.role === 'user'
                  ? 'mine'
                  : item.refused
                  ? 'refused'
                  : 'assistant'
              }`}
            >
              <div className="chat-head">
                <span className="chat-author">
                  {item.role === 'user' ? 'You' : (
                    <>
                      <ShieldCheck size={12} style={{ color: item.refused ? 'var(--amber-text)' : 'var(--sky-text)' }} />
                      Krikbuzz AI
                    </>
                  )}
                </span>
                {item.provider && <span className="chat-time">{item.provider}</span>}
              </div>
              <div>{item.text}</div>
              {item.sources && item.sources.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                  {item.sources.map((s) => (
                    <span className="badge badge-cycle" style={{ fontSize: 9 }} key={s}>
                      {s}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          <div ref={endRef} />
        </div>

        <form
          className="input-row"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-input"
            type="text"
            className="text-input"
            placeholder={listening ? 'Listening… speak your question' : 'Ask about stats, players, overs…'}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={asking}
          />
          <button
            type="button"
            className={`icon-btn mic-btn ${listening ? 'listening' : ''}`}
            style={{ height: 40, width: 40 }}
            onClick={toggleVoice}
            aria-label={listening ? 'Stop voice input' : 'Ask using voice'}
            title="Voice Ask"
          >
            {listening ? <MicOff size={16} /> : <Mic size={16} />}
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={asking || !question.trim()}
            aria-label="Ask question"
          >
            <Send size={15} />
          </button>
        </form>

        {voiceError && <div className="feedback error">{voiceError}</div>}
      </div>
    </div>
  );
}
