let _token: string | null = null;
let _patched = false;
let _refreshPromise: Promise<string | null> | null = null;

const API_BASE = import.meta.env.VITE_API_URL || "/api";

export function getToken(): string | null {
  return _token;
}

export function setToken(token: string | null) {
  _token = token;
}

// The in-memory token is empty until AuthContext finishes restoring the session
// (from the refresh cookie) on page load. Fall back to any stored token so an
// early request isn't sent unauthenticated.
function resolveToken(): string | null {
  if (_token) return _token;
  try { return localStorage.getItem("stockintel_token"); } catch { return null; }
}

function storeToken(token: string | null) {
  _token = token;
  try {
    if (token) localStorage.setItem("stockintel_token", token);
    else localStorage.removeItem("stockintel_token");
  } catch { /* ignore */ }
}

// Exchange the httpOnly refresh cookie for a fresh access token.
// Single-flight so many simultaneous 401s trigger only one refresh.
async function doRefresh(): Promise<string | null> {
  if (_refreshPromise) return _refreshPromise;
  _refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (data.token) { storeToken(data.token); return data.token; }
      return null;
    } catch {
      return null;
    } finally {
      _refreshPromise = null;
    }
  })();
  return _refreshPromise;
}

function isAuthPath(url: string): boolean {
  return /\/auth\/(login|refresh|logout|register|send|verify|forgot|reset)/.test(url);
}

export async function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const build = (tok: string | null) => {
    const headers: Record<string, string> = { ...(options.headers as Record<string, string> || {}) };
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
    return fetch(url, { ...options, headers });
  };
  let res = await build(resolveToken());
  if (res.status === 401 && !isAuthPath(url)) {
    const newToken = await doRefresh();
    if (newToken) res = await build(newToken);
  }
  return res;
}

/** Patch global fetch to include auth token for API requests (with 401 refresh) */
export function patchGlobalFetch() {
  if (_patched) return;
  _patched = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : 'url' in input ? input.url : '';
    if (url.startsWith('/api/')) {
      const build = (tok: string | null) => {
        const headers: Record<string, string> = { ...(init?.headers as Record<string, string> || {}) };
        if (tok) headers['Authorization'] = `Bearer ${tok}`;
        return originalFetch(input, { ...init, headers, credentials: init?.credentials || 'include' });
      };
      let res = await build(resolveToken());
      if (res.status === 401 && !isAuthPath(url)) {
        const newToken = await doRefresh();
        if (newToken) res = await build(newToken);
      }
      return res;
    }
    return originalFetch(input, init);
  };
}
