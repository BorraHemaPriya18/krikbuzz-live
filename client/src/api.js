const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_PREFIX = 'krikbuzz_cache_';

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function storeAuth(token, user) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // ignore storage quota errors
  }
}

export function saveOfflineSnapshot(matchId, data) {
  try {
    localStorage.setItem(
      `${CACHE_PREFIX}${matchId}`,
      JSON.stringify({ ...data, savedAt: new Date().toISOString() })
    );
  } catch {
    // ignore
  }
}

export function loadOfflineSnapshot(matchId) {
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function apiFetch(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  health: () => apiFetch('/api/health'),
  signup: (payload) => apiFetch('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),
  login: (payload) => apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  me: () => apiFetch('/api/auth/me'),
  listMatches: () => apiFetch('/api/matches'),
  getMatch: (id) => apiFetch(`/api/matches/${encodeURIComponent(id)}`),
  getBalls: (id, since = 0) => apiFetch(`/api/matches/${encodeURIComponent(id)}/balls?since=${since}`),
  getLeaderboard: (id) => apiFetch(`/api/matches/${encodeURIComponent(id)}/leaderboard`),
  getMyPredictions: (id) => apiFetch(`/api/matches/${encodeURIComponent(id)}/predictions/me`),
  submitPrediction: (id, payload) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/predictions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getChat: (id, limit = 60) => apiFetch(`/api/matches/${encodeURIComponent(id)}/chat?limit=${limit}`),
  sendChat: (id, text) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
  askMatch: (id, question) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
  simulate: (id, payload = {}) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
