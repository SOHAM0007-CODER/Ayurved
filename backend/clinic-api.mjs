import { createHash, randomBytes } from 'node:crypto';

const publicActions = new Set(['public_site', 'photo', 'availability']);
const actions = new Set([
  ...publicActions, 'me', 'book', 'my_patients', 'my_appointments', 'cancel',
  'search_patients', 'patient_record', 'staff_appointments', 'set_visit_notes',
  'complete_visit', 'save_prescription', 'add_leave', 'remove_leave', 'leaves',
  'notifications', 'archive_patient', 'deletion_log', 'restore', 'export', 'audit',
  'save_site', 'set_visibility', 'save_review', 'review_drafts', 'add_review',
  'archive_site', 'add_photo', 'remove_photo'
]);
const cookieName = 'clinic_session';
const oauthCookieName = 'clinic_oauth';
const oauthCallback = '/api/clinic/google/callback';
const oauthLifetime = 5 * 60 * 1000;
const maxBodyBytes = 460000;
const sessionLifetime = 30 * 60 * 1000;
const maxSessions = 1000;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new HttpError(415, 'JSON request required.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw new HttpError(413, 'Request too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Invalid JSON object.');
  }
}

function readCookie(req, name = cookieName) {
  const match = (req.headers.cookie || '').split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='));
  return match?.slice(name.length + 1) || '';
}

function validateConfig(env) {
  const url = env.CLINIC_SUPABASE_URL?.trim();
  const key = env.CLINIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url && !key) return null;
  if (!url || !key) throw new Error('Set both CLINIC_SUPABASE_URL and CLINIC_SUPABASE_PUBLISHABLE_KEY.');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !/^[a-z0-9-]+\.supabase\.co$/.test(parsed.hostname) ||
      parsed.pathname !== '/' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('CLINIC_SUPABASE_URL must be the HTTPS project API URL.');
  }
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) {
    throw new Error('Use a modern publishable key, never a secret or service role key.');
  }
  // Explicit loopback origin, configurable for a second local port.
  const origin = env.CLINIC_ORIGIN || `http://127.0.0.1:${env.PORT || 4173}`;
  const originUrl = new URL(origin);
  if (originUrl.origin !== origin || !['127.0.0.1', 'localhost'].includes(originUrl.hostname) ||
      !['http:', 'https:'].includes(originUrl.protocol)) throw new Error('CLINIC_ORIGIN must be a loopback origin.');
  return { url: parsed.origin, key, origin, secure: originUrl.protocol === 'https:' };
}

function statusForDatabaseError(code, status) {
  if (status === 401) return 401;
  if (code === '42501' || status === 403) return 403;
  if (code === '23505') return 409;
  if (code === 'P0002') return 404;
  if (typeof code === 'string' && (code.startsWith('22') || code.startsWith('23'))) return 400;
  if (status === 429) return 429;
  return 502;
}

export function createClinicApi(env = process.env, fetchImpl = fetch) {
  const config = validateConfig(env);
  const sessions = new Map();
  const loginAttempts = new Map();
  const oauthAttempts = new Map();

  async function upstream(path, body, token, method = 'POST') {
    const headers = { apikey: config.key, 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    let response;
    try {
      response = await fetchImpl(config.url + path, { method, headers,
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
        redirect: 'error' });
    } catch {
      throw new HttpError(503, 'Supabase is unavailable. Try again.');
    }
    const payload = await response.json().catch(() => null);
    return { response, payload };
  }

  async function rpc(action, data, token) {
    const { response, payload } = await upstream('/rest/v1/rpc/clinic_request', { p_action: action, p_data: data }, token);
    if (!response.ok) {
      const status = statusForDatabaseError(payload?.code, response.status);
      const messages = { 401: 'Your session has expired.', 403: 'Access denied.',
        409: 'Conflict. Refresh the data before retrying.', 404: 'Record unavailable.',
        400: 'The supplied details are invalid.', 429: 'Too many requests.', 502: 'Clinic API is unavailable.' };
      throw new HttpError(status, messages[status]);
    }
    return payload;
  }

  function sessionCookie(res, id, maxAge) {
    res.appendHeader('Set-Cookie', `${cookieName}=${id}; Path=/api/clinic; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`);
  }

  function oauthCookie(res, id, maxAge) {
    // Lax is necessary for the top-level OAuth redirect back to the local site.
    res.appendHeader('Set-Cookie', `${oauthCookieName}=${id}; Path=/api/clinic/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`);
  }

  async function establishSession(res, payload, oldSessionId) {
    if (sessions.size >= maxSessions && !sessions.has(oldSessionId)) throw new HttpError(503, 'Too many active sessions.');
    if (!payload?.access_token) throw new HttpError(401, 'Sign-in failed.');
    const identity = await rpc('me', {}, payload.access_token);
    const expires = Math.min(sessionLifetime, Number(payload.expires_in) * 1000 - 5000);
    if (!identity?.user_id || !Number.isFinite(expires) || expires <= 0) throw new HttpError(502, 'Invalid authentication session.');
    sessions.delete(oldSessionId);
    const id = randomBytes(32).toString('hex');
    sessions.set(id, { token: payload.access_token, userId: identity.user_id, expiresAt: Date.now() + expires });
    sessionCookie(res, id, Math.floor(expires / 1000));
    return identity;
  }

  function loginRedirect(res, success, next) {
    const location = new URL('/', config.origin);
    location.searchParams.set('clinic_google', success ? 'success' : 'error');
    if (success && next) location.searchParams.set('next', next);
    res.writeHead(303, { Location: location.pathname + location.search, 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    res.end();
  }

  async function finishGoogle(req, res) {
    const requestUrl = new URL(req.url, config.origin);
    const attemptId = readCookie(req, oauthCookieName);
    const attempt = oauthAttempts.get(attemptId);
    oauthAttempts.delete(attemptId);
    oauthCookie(res, '', 0);
    const code = requestUrl.searchParams.get('code');
    // Never forward provider error text, auth codes or tokens to the frontend.
    if (!attempt || attempt.expiresAt <= Date.now() || !code || code.length > 2048 || requestUrl.searchParams.has('error')) {
      loginRedirect(res, false);
      return;
    }
    try {
      const { response, payload } = await upstream('/auth/v1/token?grant_type=pkce', {
        auth_code: code, code_verifier: attempt.verifier
      });
      if (!response.ok) throw new HttpError(401, 'Google sign-in failed.');
      await establishSession(res, payload, attempt.oldSessionId);
      loginRedirect(res, true, attempt.next);
    } catch {
      loginRedirect(res, false);
    }
  }

  function clearExpired(now) {
    for (const [id, session] of sessions) {
      if (session.expiresAt <= now) sessions.delete(id);
    }
    for (const [ip, attempt] of loginAttempts) {
      if (attempt.until <= now) loginAttempts.delete(ip);
    }
    for (const [id, attempt] of oauthAttempts) {
      if (attempt.expiresAt <= now) oauthAttempts.delete(id);
    }
  }

  return async function clinicApi(req, res, pathname) {
    if (!pathname.startsWith('/api/clinic/') && pathname !== '/api/clinic') return false;
    try {
      if (pathname === '/api/clinic/status' && req.method === 'GET') {
        json(res, 200, { configured: Boolean(config), mode: config ? 'supabase-trial' : 'offline' });
        return true;
      }
      if (!config) throw new HttpError(503, 'The clinic backend is not configured.');
      if (pathname === oauthCallback && req.method === 'GET') {
        clearExpired(Date.now());
        await finishGoogle(req, res);
        return true;
      }
      if (req.method !== 'POST') throw new HttpError(405, 'Use POST for this endpoint.');
      // Reject cross-origin requests and CSRF even on login. JSON-only and no CORS.
      if (req.headers.origin !== config.origin || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
        throw new HttpError(403, 'Same-origin request required.');
      }
      const body = await readJson(req);
      const now = Date.now();
      clearExpired(now);
      const id = readCookie(req);
      const session = sessions.get(id);

      if (pathname === '/api/clinic/login' || pathname === '/api/clinic/google/start') {
        const ip = req.socket.remoteAddress || 'unknown';
        const attempt = loginAttempts.get(ip) || { count: 0, until: now + 60000 };
        if (attempt.count >= 10) throw new HttpError(429, 'Too many login attempts. Wait one minute.');
        attempt.count++;
        loginAttempts.set(ip, attempt);
        if (pathname === '/api/clinic/google/start') {
          const { response, payload } = await upstream('/auth/v1/settings', undefined, undefined, 'GET');
          if (!response.ok) throw new HttpError(503, 'Could not check Google sign-in availability.');
          if (payload?.external?.google !== true) throw new HttpError(503, 'Google sign-in has not been enabled in the clinic Supabase project yet.');
          oauthAttempts.delete(readCookie(req, oauthCookieName));
          if (oauthAttempts.size >= maxSessions) throw new HttpError(503, 'Too many pending sign-in attempts.');
          const attemptId = randomBytes(32).toString('hex');
          const verifier = randomBytes(32).toString('base64url');
          const challenge = createHash('sha256').update(verifier).digest('base64url');
          const next = ['booking','appointments'].includes(body.next) ? body.next : '';
          oauthAttempts.set(attemptId, { verifier, next, oldSessionId: id, expiresAt: now + oauthLifetime });
          oauthCookie(res, attemptId, oauthLifetime / 1000);
          const authorize = new URL('/auth/v1/authorize', config.url);
          authorize.search = new URLSearchParams({ provider: 'google',
            redirect_to: config.origin + oauthCallback, code_challenge: challenge,
            code_challenge_method: 's256', prompt: 'select_account' }).toString();
          json(res, 200, { url: authorize.toString() });
          return true;
        }
        if (typeof body.email !== 'string' || body.email.length > 160 ||
            typeof body.password !== 'string' || body.password.length > 1024 || !body.password) {
          throw new HttpError(400, 'Email and password are required.');
        }
        if (sessions.size >= maxSessions && !sessions.has(id)) throw new HttpError(503, 'Too many active sessions.');
        const { response, payload } = await upstream('/auth/v1/token?grant_type=password', { email: body.email, password: body.password });
        if (!response.ok || !payload?.access_token) {
          throw new HttpError(response.status === 429 ? 429 : 401, 'Sign-in failed.');
        }
        const identity = await establishSession(res, payload, id);
        json(res, 200, identity);
        return true;
      }
      if (pathname === '/api/clinic/logout') {
        if (body.expected_user && session?.userId !== body.expected_user) throw new HttpError(401, 'The browser session has changed. Sign in again.');
        sessions.delete(id);
        sessionCookie(res, '', 0);
        if (session) {
          // Revoke the upstream login session as well as the local opaque cookie.
          const { response } = await upstream('/auth/v1/logout?scope=local', undefined, session.token);
          if (!response.ok && response.status !== 401) throw new HttpError(502, 'Local sign-out completed; upstream sign-out failed.');
        }
        json(res, 200, { signed_out: true });
        return true;
      }
      if (pathname !== '/api/clinic/rpc') throw new HttpError(404, 'Unknown clinic endpoint.');
      if (!actions.has(body.action)) throw new HttpError(400, 'Unknown clinic operation.');
      if (body.expected_user && session?.userId !== body.expected_user) throw new HttpError(401, 'The browser session has changed. Sign in again.');
      if (!publicActions.has(body.action) && !session) throw new HttpError(401, 'Sign in required.');
      const data = body.data ?? {};
      if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new HttpError(400, 'Invalid operation data.');
      const result = await rpc(body.action, data, session?.token);
      json(res, 200, result);
    } catch (error) {
      json(res, error instanceof HttpError ? error.status : 500,
        { error: error instanceof HttpError ? error.message : 'Internal clinic error.' });
    }
    return true;
  };
}
