import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  ClipboardList,
  LogIn,
  LogOut,
  MessageSquare,
  Moon,
  Radio,
  Sparkles,
  Sun,
  Target,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  api,
  getStoredUser,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  storeAuth,
} from './api.js';
import { useMatchSocket } from './ws.js';
import Scoreboard from './components/Scoreboard.jsx';
import BallFeed from './components/BallFeed.jsx';
import ScorecardTab from './components/ScorecardTab.jsx';
import Predictions from './components/Predictions.jsx';
import FanChat from './components/FanChat.jsx';
import AskMatch from './components/AskMatch.jsx';
import AuthModal from './components/AuthModal.jsx';
import AdminPanel from './components/AdminPanel.jsx';

export default function App() {
  const [matches, setMatches] = useState([]);
  const [matchId, setMatchId] = useState('demo');
  const [matchMeta, setMatchMeta] = useState(null);
  const [scoreboard, setScoreboard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [user, setUser] = useState(() => getStoredUser());
  const [showAuth, setShowAuth] = useState(false);

  const [leftTab, setLeftTab] = useState('feed'); // feed | scorecard
  const [rightTab, setRightTab] = useState('predict'); // predict | chat | ask
  const [mobileTab, setMobileTab] = useState('feed'); // feed | scorecard | predict | chat | ask

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isOfflineData, setIsOfflineData] = useState(false);
  const [alertBanner, setAlertBanner] = useState(null); // { kind: 'wicket'|'six'|'four'|'info', text }
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [notifEnabled, setNotifEnabled] = useState(() => {
    try {
      return localStorage.getItem('krikbuzz_wicket_notifs') === '1';
    } catch {
      return false;
    }
  });

  const lastSeqRef = useRef(0);
  const alertTimerRef = useRef(null);
  const notifEnabledRef = useRef(notifEnabled);
  notifEnabledRef.current = notifEnabled;

  const showBanner = useCallback((kind, text, durationMs = 3400) => {
    clearTimeout(alertTimerRef.current);
    setAlertBanner({ kind, text });
    alertTimerRef.current = setTimeout(() => setAlertBanner(null), durationMs);
  }, []);

  const notifyWicket = useCallback((ball) => {
    if (!notifEnabledRef.current || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const title = `WICKET! ${ball.playerOut || ball.batter} out`;
    const body = `${ball.bowler} strikes (${ball.wicketKind}) · Score ${ball.totalTeamRuns}/${ball.totalWickets} (${ball.overs})`;
    if (navigator.serviceWorker?.controller) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, { body, icon: '/icon.svg', tag: `wkt-${ball.seq}` }))
        .catch(() => {});
    } else {
      try {
        new Notification(title, { body, icon: '/icon.svg' });
      } catch {
        // ignore
      }
    }
  }, []);

  // Sync theme attribute & browser chrome color
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#070b14' : '#ffffff');
    try {
      localStorage.setItem('krikbuzz_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Live score in browser tab title
  useEffect(() => {
    if (!scoreboard) {
      document.title = 'Krikbuzz Live — Real-Time Cricket Match Centre';
      return;
    }
    document.title = `${scoreboard.battingTeamShort} ${scoreboard.runs}/${scoreboard.wickets} (${scoreboard.overs}) — Krikbuzz Live`;
  }, [scoreboard]);

  // Load initial match list & hydrate selected match (with offline snapshot fallback)
  const loadMatchData = useCallback(async (targetId, activeUser) => {
    setLoading(true);
    setError('');
    try {
      const [listRes, detailRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.listMatches(),
        api.getMatch(targetId),
        api.getBalls(targetId, 0),
        api.getLeaderboard(targetId),
        api.getChat(targetId, 60),
      ]);

      setMatches(listRes.matches || []);
      setMatchMeta(detailRes.match);
      setScoreboard(detailRes.scoreboard);
      setSummaries(detailRes.summaries || []);
      const cycle = detailRes.scoreboard?.cycle || 1;
      const cycleBalls = (ballsRes.balls || []).filter((b) => b.cycle === cycle);
      setBalls(cycleBalls);
      lastSeqRef.current = ballsRes.lastSeq || detailRes.scoreboard?.lastSeq || 0;
      setLeaderboard(lbRes.leaderboard || []);
      setChatMessages(chatRes.messages || []);
      setIsOfflineData(false);

      saveOfflineSnapshot(targetId, {
        matchMeta: detailRes.match,
        scoreboard: detailRes.scoreboard,
        balls: cycleBalls.slice(-60),
        summaries: detailRes.summaries || [],
        leaderboard: lbRes.leaderboard || [],
      });

      if (activeUser) {
        try {
          const predRes = await api.getMyPredictions(targetId);
          setMyPredictions(predRes.predictions || []);
        } catch {
          setMyPredictions([]);
        }
      } else {
        setMyPredictions([]);
      }
    } catch (err) {
      const cached = loadOfflineSnapshot(targetId);
      if (cached) {
        setMatchMeta(cached.matchMeta);
        setScoreboard(cached.scoreboard);
        setBalls(cached.balls || []);
        setSummaries(cached.summaries || []);
        setLeaderboard(cached.leaderboard || []);
        lastSeqRef.current = cached.scoreboard?.lastSeq || 0;
        setIsOfflineData(true);
        setError('');
      } else {
        setError(`Unable to load match data: ${err.message}`);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // Validate stored auth on mount
  useEffect(() => {
    if (user) {
      api.me()
        .then((res) => setUser(res.user))
        .catch(() => {
          storeAuth('', null);
          setUser(null);
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadMatchData(matchId, user);
  }, [matchId, user?.id, loadMatchData]);

  // Persist live scorecard snapshot for offline PWA reloads
  useEffect(() => {
    if (!scoreboard || isOfflineData) return;
    saveOfflineSnapshot(matchId, {
      matchMeta,
      scoreboard,
      balls: balls.slice(-60),
      summaries,
      leaderboard,
    });
  }, [matchId, matchMeta, scoreboard, balls, summaries, leaderboard, isOfflineData]);

  const handleWsMessage = useCallback(
    (msg) => {
      if (msg.type === 'connected') {
        if (msg.scoreboard) setScoreboard(msg.scoreboard);
        if (typeof msg.lastSeq === 'number' && msg.lastSeq > lastSeqRef.current) {
          lastSeqRef.current = msg.lastSeq;
        }
        setIsOfflineData(false);
        return;
      }

      if (msg.type === 'scoreboard' && msg.scoreboard) {
        setScoreboard(msg.scoreboard);
        return;
      }

      if (msg.type === 'match_reset') {
        setScoreboard(msg.scoreboard);
        setBalls([]);
        setSummaries([]);
        showBanner('info', `New match cycle #${msg.cycle} started!`, 3200);
        return;
      }

      if (msg.type === 'ball') {
        if (msg.seq > lastSeqRef.current) {
          lastSeqRef.current = msg.seq;
        }
        setBalls((prev) => {
          if (prev.some((b) => b.seq === msg.seq)) return prev;
          const sameCycle = msg.cycle === (scoreboard?.cycle ?? msg.cycle);
          const next = sameCycle ? [...prev, msg] : [msg];
          return next.slice(-120);
        });
        if (msg.scoreboard) {
          setScoreboard(msg.scoreboard);
          setMatches((prev) =>
            prev.map((m) =>
              m.id === msg.matchId
                ? {
                    ...m,
                    status: msg.scoreboard.status,
                    scoreboard: {
                      ...m.scoreboard,
                      runs: msg.scoreboard.runs,
                      wickets: msg.scoreboard.wickets,
                      overs: msg.scoreboard.overs,
                      battingTeamShort: msg.scoreboard.battingTeamShort,
                    },
                  }
                : m
            )
          );
        }
        if (msg.isWicket) {
          showBanner('wicket', `WICKET! ${msg.playerOut || msg.batter} (${msg.wicketKind}) · ${msg.totalTeamRuns}/${msg.totalWickets}`);
          notifyWicket(msg);
        } else if (msg.eventCode === '6') {
          showBanner('six', `SIX! ${msg.batter} launches ${msg.bowler}!`, 2400);
        } else if (msg.eventCode === '4') {
          showBanner('boundary', `FOUR! ${msg.batter} finds the boundary!`, 2000);
        }
        return;
      }

      if (msg.type === 'commentary') {
        setBalls((prev) =>
          prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
        );
        return;
      }

      if (msg.type === 'innings_summary' && msg.summary) {
        setSummaries((prev) => {
          const filtered = prev.filter(
            (s) => !(s.cycle === msg.summary.cycle && s.innings === msg.summary.innings)
          );
          return [...filtered, msg.summary];
        });
        showBanner('info', `AI Innings ${msg.summary.innings} Summary ready!`, 3500);
        return;
      }

      if (msg.type === 'leaderboard') {
        setLeaderboard(msg.leaderboard || []);
        if (user) {
          api.getMyPredictions(matchId)
            .then((r) => setMyPredictions(r.predictions || []))
            .catch(() => {});
        }
        return;
      }

      if (msg.type === 'chat' && msg.message) {
        setChatMessages((prev) => {
          if (prev.some((c) => c.id === msg.message.id)) return prev;
          return [...prev.slice(-119), msg.message];
        });
      }
    },
    [matchId, scoreboard?.cycle, user, showBanner, notifyWicket]
  );

  const { status: wsStatus, replayedCount, latencyMs } = useMatchSocket({
    matchId,
    getLastSeq: () => lastSeqRef.current,
    onMessage: handleWsMessage,
  });

  const handleToggleNotifs = async () => {
    if (!('Notification' in window)) {
      showBanner('info', 'Browser notifications are not supported on this device.');
      return;
    }
    if (notifEnabled) {
      setNotifEnabled(false);
      localStorage.setItem('krikbuzz_wicket_notifs', '0');
      showBanner('info', 'Wicket alerts muted', 2000);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotifEnabled(true);
      localStorage.setItem('krikbuzz_wicket_notifs', '1');
      showBanner('info', 'Wicket push alerts enabled!', 2500);
    } else {
      showBanner('info', 'Notification permission denied by browser.', 3000);
    }
  };

  const handleAuthenticated = (token, authedUser) => {
    storeAuth(token, authedUser);
    setUser(authedUser);
    showBanner('info', `Welcome, ${authedUser.name}!`, 2400);
  };

  const handleLogout = () => {
    storeAuth('', null);
    setUser(null);
    setMyPredictions([]);
    showBanner('info', 'Signed out', 1800);
  };

  const teamColors = {
    team1: matchMeta?.team1?.color,
    team2: matchMeta?.team2?.color,
  };

  const renderPredictions = () => (
    <Predictions
      matchId={matchId}
      scoreboard={scoreboard}
      user={user}
      onRequireAuth={() => setShowAuth(true)}
      myPredictions={myPredictions}
      onPredictionCreated={(p) => setMyPredictions((prev) => [p, ...prev])}
      leaderboard={leaderboard}
    />
  );

  const renderChat = () => (
    <FanChat
      matchId={matchId}
      messages={chatMessages}
      user={user}
      onRequireAuth={() => setShowAuth(true)}
      onMessageSent={(msg) =>
        setChatMessages((prev) => (prev.some((c) => c.id === msg.id) ? prev : [...prev, msg]))
      }
    />
  );

  const renderAsk = () => <AskMatch matchId={matchId} />;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#top" aria-label="Krikbuzz Live home">
            <div className="brand-mark">
              <Zap size={18} color="#fff" strokeWidth={2.5} />
            </div>
            <div className="brand-text">
              <span className="brand-name">Krikbuzz Live</span>
              <span className="brand-sub">AI Match Centre</span>
            </div>
          </a>

          <div className="topbar-actions">
            <div
              className={`status-pill ${wsStatus}`}
              title={
                replayedCount > 0
                  ? `Replayed ${replayedCount} missed ball(s)`
                  : latencyMs
                  ? `WS RTT ${latencyMs}ms`
                  : 'Live link status'
              }
            >
              <span className="pulse-dot" />
              <span>{wsStatus === 'live' ? `Live${latencyMs ? ` · ${latencyMs}ms` : ''}` : wsStatus}</span>
            </div>

            <button
              type="button"
              className="icon-btn"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            >
              {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
            </button>

            <button
              type="button"
              className={`icon-btn ${notifEnabled ? 'active' : ''}`}
              onClick={handleToggleNotifs}
              aria-label={notifEnabled ? 'Disable wicket notifications' : 'Enable wicket notifications'}
              title={notifEnabled ? 'Wicket alerts ON' : 'Enable wicket push alerts'}
            >
              {notifEnabled ? <Bell size={15} /> : <BellOff size={15} />}
            </button>

            {user ? (
              <button
                type="button"
                className="icon-btn"
                onClick={handleLogout}
                title={`Signed in as ${user.name} (${user.role}) — click to sign out`}
                aria-label="Sign out"
              >
                <span className="hide-mobile">{user.name}</span>
                <LogOut size={15} />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAuth(true)}
              >
                <LogIn size={14} /> <span className="hide-mobile">Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {alertBanner && (
        <div
          className={`wicket-banner ${alertBanner.kind === 'six' ? 'six' : alertBanner.kind === 'boundary' ? 'boundary' : ''}`}
          role="status"
          aria-live="assertive"
        >
          <Activity size={16} />
          <span>{alertBanner.text}</span>
        </div>
      )}

      <main className="main-container" id="top">
        {matches.length > 1 && (
          <div className="match-strip" role="tablist" aria-label="Select live match">
            {matches.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={m.id === matchId}
                className={`match-chip ${m.id === matchId ? 'selected' : ''}`}
                onClick={() => {
                  if (m.id !== matchId) {
                    setAlertBanner(null);
                    setBalls([]);
                    setSummaries([]);
                    setMatchId(m.id);
                  }
                }}
              >
                <div>
                  <div className="match-chip-title">{m.title}</div>
                  <div className="match-chip-meta mono">
                    {m.scoreboard.battingTeamShort} {m.scoreboard.runs}/{m.scoreboard.wickets} ({m.scoreboard.overs})
                    {m.isDemo ? ' · Auto-Live' : ''}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}

        {(isOfflineData || wsStatus === 'offline') && (
          <div className="offline-banner" role="status">
            <WifiOff size={15} />
            <span>
              You&apos;re offline — showing cached scorecard. Missed balls will auto-sync when you reconnect.
            </span>
          </div>
        )}

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => loadMatchData(matchId, user)}>
              Retry
            </button>
          </div>
        )}

        {user?.role === 'admin' && (
          <AdminPanel
            matchId={matchId}
            onNotice={(msg, isErr) => showBanner(isErr ? 'wicket' : 'info', msg, 2400)}
          />
        )}

        <Scoreboard scoreboard={scoreboard} teamColors={teamColors} />

        {loading ? (
          <div className="skeleton" style={{ height: 320 }} aria-label="Loading match details" />
        ) : (
          <>
            {/* Desktop 2-column layout */}
            <div className="workspace-grid desktop-grid">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="tab-bar" role="tablist" aria-label="Match feed and scorecard tabs" style={{ borderRadius: 14, border: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftTab === 'feed'}
                    className={`tab-btn ${leftTab === 'feed' ? 'active' : ''}`}
                    onClick={() => {
                      setLeftTab('feed');
                      setMobileTab('feed');
                    }}
                  >
                    <Radio size={14} /> Live Ball Feed
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={leftTab === 'scorecard'}
                    className={`tab-btn ${leftTab === 'scorecard' ? 'active' : ''}`}
                    onClick={() => {
                      setLeftTab('scorecard');
                      setMobileTab('scorecard');
                    }}
                  >
                    <ClipboardList size={14} /> Scorecard
                  </button>
                </div>

                {leftTab === 'feed' ? (
                  <BallFeed balls={balls} summaries={summaries} />
                ) : (
                  <ScorecardTab scoreboard={scoreboard} />
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="tab-bar" role="tablist" aria-label="Interactive match tools" style={{ borderRadius: 14, border: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === 'predict'}
                    className={`tab-btn ${rightTab === 'predict' ? 'active' : ''}`}
                    onClick={() => {
                      setRightTab('predict');
                      setMobileTab('predict');
                    }}
                  >
                    <Target size={14} /> Predict
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === 'chat'}
                    className={`tab-btn ${rightTab === 'chat' ? 'active' : ''}`}
                    onClick={() => {
                      setRightTab('chat');
                      setMobileTab('chat');
                    }}
                  >
                    <MessageSquare size={14} /> Chat
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rightTab === 'ask'}
                    className={`tab-btn ${rightTab === 'ask' ? 'active' : ''}`}
                    onClick={() => {
                      setRightTab('ask');
                      setMobileTab('ask');
                    }}
                  >
                    <Sparkles size={14} /> Ask AI
                  </button>
                </div>

                {rightTab === 'predict' && renderPredictions()}
                {rightTab === 'chat' && renderChat()}
                {rightTab === 'ask' && renderAsk()}
              </div>
            </div>

            {/* Mobile single-column active tab view */}
            <div className="mobile-only">
              {mobileTab === 'feed' && <BallFeed balls={balls} summaries={summaries} />}
              {mobileTab === 'scorecard' && <ScorecardTab scoreboard={scoreboard} />}
              {mobileTab === 'predict' && renderPredictions()}
              {mobileTab === 'chat' && renderChat()}
              {mobileTab === 'ask' && renderAsk()}
            </div>
          </>
        )}
      </main>

      <nav className="mobile-bottom-nav" role="tablist" aria-label="Mobile navigation">
        {[
          { id: 'feed', label: 'Feed', Icon: Radio },
          { id: 'scorecard', label: 'Card', Icon: ClipboardList },
          { id: 'predict', label: 'Predict', Icon: Target },
          { id: 'chat', label: 'Chat', Icon: MessageSquare },
          { id: 'ask', label: 'Ask AI', Icon: Sparkles },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mobileTab === id}
            className={`mob-nav-btn ${mobileTab === id ? 'active' : ''}`}
            onClick={() => {
              setMobileTab(id);
              if (id === 'feed' || id === 'scorecard') setLeftTab(id);
              else setRightTab(id);
            }}
          >
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {showAuth && (
        <AuthModal
          onClose={() => setShowAuth(false)}
          onAuthenticated={handleAuthenticated}
        />
      )}
    </div>
  );
}
