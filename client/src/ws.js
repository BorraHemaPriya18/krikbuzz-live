import { useEffect, useRef, useState } from 'react';

export function useMatchSocket({ matchId, getLastSeq, onMessage }) {
  const [status, setStatus] = useState('connecting'); // connecting | live | reconnecting | offline
  const [replayedCount, setReplayedCount] = useState(0);
  const [latencyMs, setLatencyMs] = useState(null);
  const onMessageRef = useRef(onMessage);
  const getLastSeqRef = useRef(getLastSeq);

  onMessageRef.current = onMessage;
  getLastSeqRef.current = getLastSeq;

  useEffect(() => {
    if (!matchId) return undefined;

    let ws = null;
    let closedByEffect = false;
    let attempt = 0;
    let retryTimer = null;
    let pingTimer = null;
    let pingSentAt = 0;

    const connect = () => {
      if (closedByEffect) return;
      if (!navigator.onLine) {
        setStatus('offline');
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = Math.max(0, Number(getLastSeqRef.current?.() || 0));
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

      setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      try {
        ws = new WebSocket(url);
      } catch {
        scheduleRetry();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        setStatus('live');
        pingSentAt = performance.now();
        ws.send(JSON.stringify({ type: 'ping' }));
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            pingSentAt = performance.now();
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 15000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'pong') {
            setLatencyMs(Math.max(1, Math.round(performance.now() - pingSentAt)));
            return;
          }
          if (msg.type === 'connected') {
            setReplayedCount(msg.replayedCount || 0);
            setStatus('live');
          }
          onMessageRef.current?.(msg);
        } catch {
          // ignore malformed frame
        }
      };

      ws.onerror = () => {
        // onclose will trigger retry
      };

      ws.onclose = () => {
        clearInterval(pingTimer);
        if (closedByEffect) return;
        if (!navigator.onLine) {
          setStatus('offline');
        } else {
          setStatus('reconnecting');
          scheduleRetry();
        }
      };
    };

    const scheduleRetry = () => {
      clearTimeout(retryTimer);
      const delay = Math.min(8000, 600 * Math.pow(1.6, attempt));
      attempt += 1;
      retryTimer = setTimeout(connect, delay);
    };

    const handleOnline = () => {
      attempt = 0;
      clearTimeout(retryTimer);
      connect();
    };
    const handleOffline = () => {
      setStatus('offline');
      if (ws) ws.close();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      closedByEffect = true;
      clearTimeout(retryTimer);
      clearInterval(pingTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (ws) ws.close();
    };
  }, [matchId]);

  return { status, replayedCount, latencyMs };
}
