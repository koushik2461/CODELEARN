import http from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const MAX_BODY_BYTES = 128 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LOCALES = new Set(['en', 'te', 'hi']);

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extraHeaders });
  res.end(body);
}

function safeEqualSet(value, allowed) { return typeof value === 'string' && allowed.has(value); }

function parseConfig(env) {
  const url = env.SUPABASE_URL || '';
  const key = env.SUPABASE_PUBLISHABLE_KEY || '';
  let validUrl = false;
  try { const parsed = new URL(url); validUrl = parsed.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(parsed.hostname); } catch { /* missing or malformed */ }
  let looksPrivileged = key.trim().startsWith('sb_secret_');
  const jwtParts = key.trim().split('.');
  if (jwtParts.length === 3) {
    try { looksPrivileged ||= JSON.parse(Buffer.from(jwtParts[1], 'base64url').toString('utf8')).role === 'service_role'; } catch { /* opaque publishable formats are checked by Supabase */ }
  }
  const keyPresent = Boolean(key.trim());
  const configured = Boolean(validUrl && keyPresent && !looksPrivileged);
  return {
    url: validUrl ? url.replace(/\/$/, '') : '',
    key: key.trim(),
    configured,
    diagnostics: { urlPresent: Boolean(url.trim()), urlValid: validUrl, keyPresent, keyPrivileged: looksPrivileged, configured }
  };
}

function createRateLimiter({ windowMs = 60_000, maxRequests = 120, now = Date.now } = {}) {
  const buckets = new Map();
  return (key) => {
    const time = now();
    let bucket = buckets.get(key);
    if (!bucket || time >= bucket.resetAt) bucket = { count: 0, resetAt: time + windowMs };
    bucket.count += 1;
    buckets.set(key, bucket);
    if (buckets.size > 2_000) for (const [id, value] of buckets) if (time >= value.resetAt) buckets.delete(id);
    return { allowed: bucket.count <= maxRequests, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - time) / 1000)) };
  };
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) { const error = new Error('Request body is too large.'); error.status = 413; throw error; }
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { const error = new Error('Request body must be valid JSON.'); error.status = 400; throw error; }
}

function requireObject(value, message = 'Request body must be a JSON object.') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error(message), { status: 400, code: 'invalid_request_body' });
  return value;
}

function rejectUnknownKeys(value, allowed) {
  if (Object.keys(value).some((key) => !allowed.has(key))) throw Object.assign(new Error('Request contains fields that are not allowed.'), { status: 400, code: 'unknown_fields' });
}

function createSupabaseClient(config, fetchImpl) {
  async function authPost(path, body, token) {
    if (!config.configured) throw Object.assign(new Error('Supabase is not configured. Set the backend environment variables.'), { status: 503, code: 'backend_not_configured' });
    const headers = { apikey: config.key, accept: 'application/json', 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    let response;
    try { response = await fetchImpl(`${config.url}${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) }); }
    catch { throw Object.assign(new Error('The authentication service could not be reached.'), { status: 502, code: 'upstream_unavailable' }); }
    let data = null;
    const text = await response.text();
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!response.ok) {
      if (response.status === 429) throw Object.assign(new Error('Too many authentication attempts. Try again later.'), { status: 429, code: 'auth_rate_limited' });
      if (response.status === 401 || response.status === 400 || response.status === 422) throw Object.assign(new Error('The authentication request could not be completed. Check the details and try again.'), { status: response.status === 400 || response.status === 422 ? 400 : 401, code: 'auth_request_rejected' });
      throw Object.assign(new Error('The authentication service could not complete the request.'), { status: 502, code: 'upstream_auth_error' });
    }
    return data;
  }
  async function request(path, token, { method = 'GET', body, prefer } = {}) {
    if (!config.configured) throw Object.assign(new Error('Supabase is not configured. Set the backend environment variables.'), { status: 503, code: 'backend_not_configured' });
    const headers = { apikey: config.key, authorization: `Bearer ${token}`, accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (prefer) headers.prefer = prefer;
    let response;
    try { response = await fetchImpl(`${config.url}${path}`, { method, headers, signal: AbortSignal.timeout(10_000), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); }
    catch { throw Object.assign(new Error('The database service could not be reached.'), { status: 502, code: 'upstream_unavailable' }); }
    const text = await response.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = null; } }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw Object.assign(new Error('The session is invalid or this action is not allowed.'), { status: response.status, code: 'upstream_authorization_failed' });
      if (response.status === 404) throw Object.assign(new Error('The requested record was not found.'), { status: 404, code: 'not_found' });
      const databaseCode = typeof data?.code === 'string' ? data.code : '';
      if (databaseCode === 'P0001') throw Object.assign(new Error('This practice limit has been reached. Try again later.'), { status: 429, code: 'practice_limit_reached' });
      if (databaseCode === '22023') throw Object.assign(new Error('The request contains invalid or unavailable practice data.'), { status: 400, code: 'invalid_practice_request' });
      if (databaseCode === '42501') throw Object.assign(new Error('This action is not allowed for the current account or session.'), { status: 403, code: 'not_authorized' });
      if (databaseCode === '23514') throw Object.assign(new Error('The requested operation conflicts with the current learning state.'), { status: 422, code: 'learning_state_conflict' });
      if (databaseCode === '23503' || databaseCode === '23505') throw Object.assign(new Error('The requested change conflicts with existing learning data.'), { status: 409, code: 'data_conflict' });
      throw Object.assign(new Error('The database request failed.'), { status: 502, code: 'database_error' });
    }
    return data;
  }
  return {
    signUp: (email, password) => authPost('/auth/v1/signup', { email, password }),
    signIn: (email, password) => authPost('/auth/v1/token?grant_type=password', { email, password }),
    refreshSession: (refreshToken) => authPost('/auth/v1/token?grant_type=refresh_token', { refresh_token: refreshToken }),
    signOut: (token) => authPost('/auth/v1/logout', {}, token),
    async getUser(token) {
      if (!config.configured) throw Object.assign(new Error('Supabase is not configured. Set the backend environment variables.'), { status: 503, code: 'backend_not_configured' });
      let response;
      try { response = await fetchImpl(`${config.url}/auth/v1/user`, { headers: { apikey: config.key, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) }); }
      catch { throw Object.assign(new Error('The authentication service could not be reached.'), { status: 502, code: 'upstream_unavailable' }); }
      if (!response.ok) throw Object.assign(new Error('A valid sign-in session is required.'), { status: 401, code: 'unauthorized' });
      const user = await response.json();
      if (!user || typeof user.id !== 'string' || !UUID_RE.test(user.id)) throw Object.assign(new Error('The authentication service returned an invalid identity.'), { status: 401, code: 'unauthorized' });
      return user;
    },
    select: (table, query, token) => request(`/rest/v1/${table}?${query}`, token),
    insert: (table, body, token, returning = 'representation') => request(`/rest/v1/${table}`, token, { method: 'POST', body, prefer: `return=${returning}` }),
    patch: (table, query, body, token, returning = 'representation') => request(`/rest/v1/${table}?${query}`, token, { method: 'PATCH', body, prefer: `return=${returning}` }),
    delete: (table, query, token) => request(`/rest/v1/${table}?${query}`, token, { method: 'DELETE', prefer: 'return=minimal' }),
    rpc: (name, body, token) => request(`/rest/v1/rpc/${name}`, token, { method: 'POST', body })
  };
}

function bearerToken(req) {
  const value = req.headers.authorization || '';
  return /^Bearer\s+\S+$/i.test(value) ? value.replace(/^Bearer\s+/i, '') : null;
}

function decodeName(value) {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  return clean.length >= 1 && clean.length <= 60 ? clean : null;
}

function validUuid(value) { return typeof value === 'string' && UUID_RE.test(value); }
function publicUser(value) {
  if (!value || !validUuid(value.id)) return null;
  return { id: value.id, email: typeof value.email === 'string' ? value.email : null, emailVerified: Boolean(value.email_confirmed_at || value.email_confirmed) };
}
function authSessionPayload(value) {
  if (!value || typeof value.access_token !== 'string' || typeof value.refresh_token !== 'string') return null;
  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    expiresIn: Number.isFinite(value.expires_in) ? value.expires_in : null,
    expiresAt: Number.isFinite(value.expires_at) ? value.expires_at : null,
    tokenType: typeof value.token_type === 'string' ? value.token_type : 'bearer',
    user: publicUser(value.user)
  };
}
function validRelativePath(value) {
  if (typeof value !== 'string') return false;
  const clean = value.trim();
  return clean.length >= 1 && clean.length <= 240 && !clean.startsWith('/') && !clean.includes('\\')
    && !clean.split('/').some((part) => part === '' || part === '.' || part === '..' || /[\u0000-\u001f]/.test(part));
}

function errorPayload(error) {
  const status = Number.isInteger(error.status) ? error.status : 500;
  const message = status >= 500 && status !== 503 ? 'The request could not be completed.' : error.message;
  return { status, payload: { error: { code: error.code || (status === 500 ? 'internal_error' : 'request_error'), message } } };
}

export function createCodelearnServer({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now, rateLimit = {} } = {}) {
  const config = parseConfig(env);
  const db = createSupabaseClient(config, fetchImpl);
  const allowOrigin = new Set((env.CODELEARN_ALLOWED_ORIGINS || 'http://localhost:4173,http://127.0.0.1:4173').split(',').map((value) => value.trim()).filter(Boolean));
  const checkRate = createRateLimiter({ ...rateLimit, now });
  const checkAuthRate = createRateLimiter({ windowMs: 15 * 60_000, maxRequests: 10, now });

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && !allowOrigin.has(origin)) return json(res, 403, { error: { code: 'origin_not_allowed', message: 'This local origin is not allowed.' } });
    const cors = origin ? { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS' } : {};
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    const rate = checkRate(req.socket.remoteAddress || 'unknown');
    if (!rate.allowed) return json(res, 429, { error: { code: 'rate_limited', message: 'Too many requests. Try again shortly.' } }, { ...cors, 'retry-after': String(rate.retryAfter) });
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, {
        status: 'ok', service: 'codelearn-backend', supabaseConfigured: config.configured,
        configuration: config.diagnostics, compiler: 'not_configured'
      }, cors);
      if (!url.pathname.startsWith('/api/v1/')) return json(res, 404, { error: { code: 'not_found', message: 'Route not found.' } }, cors);

      const authRoute = req.method === 'POST' && ['/api/v1/auth/signup', '/api/v1/auth/login', '/api/v1/auth/refresh'].includes(url.pathname);
      if (authRoute) {
        const authRate = checkAuthRate(req.socket.remoteAddress || 'unknown');
        if (!authRate.allowed) return json(res, 429, { error: { code: 'auth_rate_limited', message: 'Too many authentication attempts. Try again later.' } }, { ...cors, 'retry-after': String(authRate.retryAfter) });
        const input = requireObject(await readJson(req));
        if (url.pathname.endsWith('/refresh')) {
          rejectUnknownKeys(input, new Set(['refreshToken']));
          if (typeof input.refreshToken !== 'string' || input.refreshToken.length < 16 || input.refreshToken.length > 4096) throw Object.assign(new Error('refreshToken is invalid.'), { status: 400, code: 'invalid_auth_request' });
          const session = await db.refreshSession(input.refreshToken);
          return json(res, 200, { session: authSessionPayload(session) }, cors);
        }
        rejectUnknownKeys(input, new Set(['email', 'password']));
        const isSignup = url.pathname.endsWith('/signup');
        if (typeof input.email !== 'string' || input.email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())
          || typeof input.password !== 'string' || Buffer.byteLength(input.password, 'utf8') < (isSignup ? 8 : 1) || Buffer.byteLength(input.password, 'utf8') > 128) {
          throw Object.assign(new Error(isSignup ? 'Provide a valid email and a signup password between 8 and 128 bytes.' : 'Provide a valid email and password.'), { status: 400, code: 'invalid_auth_request' });
        }
        const data = isSignup
          ? await db.signUp(input.email.trim(), input.password)
          : await db.signIn(input.email.trim(), input.password);
        const status = isSignup ? 201 : 200;
        return json(res, status, { session: data?.access_token ? authSessionPayload(data) : null, user: publicUser(data?.user || data) }, cors);
      }

      const token = bearerToken(req);
      if (!token) throw Object.assign(new Error('A valid sign-in session is required.'), { status: 401, code: 'unauthorized' });
      const user = await db.getUser(token);

      if (req.method === 'GET' && url.pathname === '/api/v1/session') return json(res, 200, { user: { id: user.id, email: user.email || null, emailVerified: Boolean(user.email_confirmed_at) } }, cors);
      if (req.method === 'POST' && url.pathname === '/api/v1/auth/logout') {
        await db.signOut(token);
        return json(res, 200, { signedOut: true }, cors);
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/curriculum') {
        const [courseRows, moduleRows, lessonRows, levelRows] = await Promise.all([
          db.select('courses', 'select=id,course_key,title,course_translations(locale,title,description)&order=course_key.asc', token),
          db.select('modules', 'select=id,course_id,legacy_key,sort_order,title,module_translations(locale,title,description)&order=course_id.asc,sort_order.asc', token),
          db.select('lessons', 'select=id,module_id,legacy_key,sort_order,lesson_translations(locale,title,content_version,updated_at)&order=module_id.asc,sort_order.asc', token),
          db.select('lesson_levels', 'select=id,lesson_id,level_number,title,passing_score&order=lesson_id.asc,level_number.asc', token)
        ]);
        return json(res, 200, { courses: (courseRows || []).map((row) => ({ id: row.id, courseKey: row.course_key, keyTitle: row.title, translations: row.course_translations || [] })),
          modules: (moduleRows || []).map((row) => ({ id: row.id, courseId: row.course_id, legacyKey: row.legacy_key, order: row.sort_order, keyTitle: row.title, translations: row.module_translations || [] })),
          lessons: (lessonRows || []).map((row) => ({ id: row.id, moduleId: row.module_id, legacyKey: row.legacy_key, order: row.sort_order,
            translations: (row.lesson_translations || []).map((translation) => ({ locale: translation.locale, title: translation.title, contentVersion: translation.content_version, updatedAt: translation.updated_at })) })),
          levels: (levelRows || []).map((row) => ({ id: row.id, lessonId: row.lesson_id, number: row.level_number, title: row.title, passingScore: row.passing_score })) }, cors);
      }

      if (url.pathname === '/api/v1/me' && req.method === 'GET') {
        const rows = await db.select('student_profiles', `select=user_id,display_name,preferred_locale,created_at,updated_at&user_id=eq.${user.id}&limit=1`, token);
        return json(res, 200, { profile: rows?.[0] || null }, cors);
      }
      if (url.pathname === '/api/v1/me' && req.method === 'PATCH') {
        const input = requireObject(await readJson(req));
        const allowed = new Set(['displayName', 'preferredLocale']);
        rejectUnknownKeys(input, allowed);
        if (Object.keys(input).length === 0) throw Object.assign(new Error('Provide displayName and/or preferredLocale only.'), { status: 400, code: 'invalid_profile' });
        const update = {};
        if ('displayName' in input) { const name = decodeName(input.displayName); if (!name) throw Object.assign(new Error('displayName must contain 1–60 characters.'), { status: 400, code: 'invalid_profile' }); update.display_name = name; }
        if ('preferredLocale' in input) { if (!safeEqualSet(input.preferredLocale, LOCALES)) throw Object.assign(new Error('preferredLocale must be en, te, or hi.'), { status: 400, code: 'invalid_profile' }); update.preferred_locale = input.preferredLocale; }
        const rows = await db.patch('student_profiles', `user_id=eq.${user.id}`, update, token);
        return json(res, 200, { profile: rows?.[0] || null }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/me/progress') {
        const lessonId = url.searchParams.get('lessonId');
        if (lessonId && !validUuid(lessonId)) throw Object.assign(new Error('lessonId must be a UUID.'), { status: 400, code: 'invalid_lesson_id' });
        const filter = lessonId ? `&lesson_id=eq.${lessonId}` : '';
        const rows = await db.select('user_lesson_progress', `select=lesson_id,current_level,status,best_score,started_at,completed_at,updated_at&user_id=eq.${user.id}${filter}&order=updated_at.desc&limit=200`, token);
        return json(res, 200, { progress: rows || [] }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/me/progress/summary') {
        const [courses, modules, lessons, levels, sessions] = await Promise.all([
          db.select('user_course_progress', `select=course_id,status,started_at,completed_at,updated_at&user_id=eq.${user.id}&order=updated_at.desc&limit=200`, token),
          db.select('user_module_progress', `select=module_id,status,started_at,completed_at,updated_at&user_id=eq.${user.id}&order=updated_at.desc&limit=500`, token),
          db.select('user_lesson_progress', `select=lesson_id,current_level,status,best_score,started_at,completed_at,updated_at&user_id=eq.${user.id}&order=updated_at.desc&limit=500`, token),
          db.select('user_level_progress', `select=level_id,status,best_score,attempts,completed_at,updated_at&user_id=eq.${user.id}&order=updated_at.desc&limit=1000`, token),
          db.select('practice_sessions', `select=id,lesson_id,level_id,status,score,started_at,completed_at&user_id=eq.${user.id}&order=started_at.desc&limit=500`, token)
        ]);
        return json(res, 200, { progress: { courses: courses || [], modules: modules || [], lessons: lessons || [], levels: levels || [], sessions: sessions || [] } }, cors);
      }
      const lessonQuestionsMatch = url.pathname.match(/^\/api\/v1\/lessons\/([0-9a-f-]+)\/levels\/([0-9]+)\/questions$/i);
      if (req.method === 'GET' && lessonQuestionsMatch) {
        const [, lessonId, levelText] = lessonQuestionsMatch;
        const levelNumber = Number(levelText);
        const locale = url.searchParams.get('locale') || 'en';
        if (!validUuid(lessonId) || !Number.isInteger(levelNumber) || levelNumber < 1 || levelNumber > 100 || !safeEqualSet(locale, LOCALES)) throw Object.assign(new Error('Provide a valid lesson ID, level number, and locale (en, te, hi).'), { status: 400, code: 'invalid_question_request' });
        const levels = await db.select('lesson_levels', `select=id&lesson_id=eq.${lessonId}&level_number=eq.${levelNumber}&limit=1`, token);
        if (!levels?.[0]) return json(res, 404, { error: { code: 'not_found', message: 'Published lesson level not found.' } }, cors);
        const rows = await db.select('questions', `select=id,question_type,difficulty,sort_order,question_translations!inner(prompt,locale),question_options(id,sort_order,question_option_translations!inner(text,locale))&level_id=eq.${levels[0].id}&question_translations.locale=eq.${locale}&question_options.question_option_translations.locale=eq.${locale}&order=sort_order.asc&question_options.order=sort_order.asc`, token);
        const questions = (rows || []).map((row) => ({
          id: row.id, type: row.question_type, difficulty: row.difficulty, order: row.sort_order,
          prompt: row.question_translations?.[0]?.prompt || '',
          options: (row.question_options || []).map((option) => ({ id: option.id, order: option.sort_order, text: option.question_option_translations?.[0]?.text || '' }))
        }));
        return json(res, 200, { lessonId, levelNumber, locale, questions }, cors);
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/practice-sessions') {
        const input = requireObject(await readJson(req));
        rejectUnknownKeys(input, new Set(['lessonId', 'levelNumber']));
        if (!validUuid(input.lessonId) || !Number.isInteger(input.levelNumber) || input.levelNumber < 1 || input.levelNumber > 100) throw Object.assign(new Error('lessonId must be a UUID and levelNumber must be between 1 and 100.'), { status: 400, code: 'invalid_session' });
        const session = await db.rpc('start_lesson_session', { p_lesson_id: input.lessonId, p_level_number: input.levelNumber }, token);
        return json(res, 201, { session }, cors);
      }
      const attemptMatch = url.pathname.match(/^\/api\/v1\/practice-sessions\/([0-9a-f-]+)\/attempts$/i);
      if (req.method === 'POST' && attemptMatch) {
        if (!validUuid(attemptMatch[1])) throw Object.assign(new Error('Invalid practice session ID.'), { status: 400, code: 'invalid_session_id' });
        const input = requireObject(await readJson(req));
        rejectUnknownKeys(input, new Set(['questionId', 'selectedOptionId', 'locale']));
        if (!validUuid(input.questionId) || !validUuid(input.selectedOptionId) || !safeEqualSet(input.locale, LOCALES)) throw Object.assign(new Error('questionId, selectedOptionId and locale are required and must be valid.'), { status: 400, code: 'invalid_attempt' });
        const result = await db.rpc('submit_question_attempt', { p_session_id: attemptMatch[1], p_question_id: input.questionId, p_selected_option_id: input.selectedOptionId, p_locale: input.locale }, token);
        return json(res, 200, { result }, cors);
      }
      const sessionActionMatch = url.pathname.match(/^\/api\/v1\/practice-sessions\/([0-9a-f-]+)\/(finalize|abandon)$/i);
      if (req.method === 'POST' && sessionActionMatch) {
        const [, sessionId, action] = sessionActionMatch;
        if (!validUuid(sessionId)) throw Object.assign(new Error('Invalid practice session ID.'), { status: 400, code: 'invalid_session_id' });
        const input = requireObject(await readJson(req));
        rejectUnknownKeys(input, new Set());
        const rpc = action.toLowerCase() === 'finalize' ? 'finalize_practice_session' : 'abandon_practice_session';
        const result = await db.rpc(rpc, { p_session_id: sessionId }, token);
        return json(res, 200, { result }, cors);
      }
      const sessionMatch = url.pathname.match(/^\/api\/v1\/practice-sessions\/([0-9a-f-]+)$/i);
      if (sessionMatch && !validUuid(sessionMatch[1])) throw Object.assign(new Error('Invalid practice session ID.'), { status: 400, code: 'invalid_session_id' });
      if (req.method === 'GET' && sessionMatch) {
        const rows = await db.select('practice_sessions', `select=id,lesson_id,level_id,status,score,passing_score_snapshot,completion_result,started_at,completed_at&user_id=eq.${user.id}&id=eq.${sessionMatch[1]}&limit=1`, token);
        if (!rows?.[0]) throw Object.assign(new Error('Practice session not found.'), { status: 404, code: 'not_found' });
        return json(res, 200, { session: rows[0] }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/submissions') {
        const rows = await db.select('submissions', `select=id,session_id,level_id,question_id,attempt_number,is_scored,status,score,created_at&user_id=eq.${user.id}&order=created_at.desc&limit=200`, token);
        return json(res, 200, { submissions: rows || [] }, cors);
      }
      const codeSubmissionMatch = url.pathname.match(/^\/api\/v1\/practice-sessions\/([0-9a-f-]+)\/submissions$/i);
      if (req.method === 'POST' && codeSubmissionMatch) {
        if (!validUuid(codeSubmissionMatch[1])) throw Object.assign(new Error('Invalid practice session ID.'), { status: 400, code: 'invalid_session_id' });
        const input = requireObject(await readJson(req));
        rejectUnknownKeys(input, new Set(['questionId', 'language', 'sourceCode']));
        if (!validUuid(input.questionId) || input.language !== 'c' || typeof input.sourceCode !== 'string' || !input.sourceCode.trim() || Buffer.byteLength(input.sourceCode, 'utf8') > 100_000) {
          throw Object.assign(new Error('Provide a valid question ID, C language, and source code up to 100 KB.'), { status: 400, code: 'invalid_submission' });
        }
        const queued = await db.rpc('queue_code_submission', { p_session_id: codeSubmissionMatch[1], p_question_id: input.questionId, p_language: input.language, p_source_code: input.sourceCode }, token);
        return json(res, 202, { submission: queued, message: 'Code saved. Evaluation is not configured, so it has not been run.' }, cors);
      }
      const submissionMatch = url.pathname.match(/^\/api\/v1\/submissions\/([0-9a-f-]+)$/i);
      if (submissionMatch && !validUuid(submissionMatch[1])) throw Object.assign(new Error('Invalid submission ID.'), { status: 400, code: 'invalid_submission_id' });
      if (req.method === 'GET' && submissionMatch) {
        const rows = await db.select('submissions', `select=id,session_id,level_id,question_id,attempt_number,is_scored,source_code,status,score,created_at&user_id=eq.${user.id}&id=eq.${submissionMatch[1]}&limit=1`, token);
        if (!rows?.[0]) throw Object.assign(new Error('Submission not found.'), { status: 404, code: 'not_found' });
        return json(res, 200, { submission: rows[0] }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/workspace/projects') {
        const rows = await db.select('coding_projects', `select=id,name,created_at,updated_at&order=updated_at.desc&limit=100`, token);
        return json(res, 200, { projects: rows || [] }, cors);
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/workspace/projects') {
        const input = requireObject(await readJson(req)); const name = decodeName(input.name);
        rejectUnknownKeys(input, new Set(['name']));
        if (!name) throw Object.assign(new Error('Project name must contain 1–60 characters.'), { status: 400, code: 'invalid_project' });
        const spaces = await db.select('coding_workspaces', `select=id&user_id=eq.${user.id}&limit=1`, token);
        if (!spaces?.[0]) throw Object.assign(new Error('Workspace is not initialized for this account.'), { status: 409, code: 'workspace_not_ready' });
        const projects = await db.insert('coding_projects', { workspace_id: spaces[0].id, name }, token);
        return json(res, 201, { project: projects?.[0] || null }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/workspace') {
        const spaces = await db.select('coding_workspaces', `select=id,user_id,preferences,created_at&user_id=eq.${user.id}&limit=1`, token);
        return json(res, 200, { workspace: spaces?.[0] || null }, cors);
      }
      const projectFilesMatch = url.pathname.match(/^\/api\/v1\/workspace\/projects\/([0-9a-f-]+)\/files$/i);
      if (projectFilesMatch && !validUuid(projectFilesMatch[1])) throw Object.assign(new Error('Invalid project ID.'), { status: 400, code: 'invalid_project_id' });
      if (projectFilesMatch && req.method === 'GET') {
        const files = await db.select('coding_files', `select=id,project_id,path,language,source_code,created_at,updated_at&project_id=eq.${projectFilesMatch[1]}&order=path.asc&limit=200`, token);
        return json(res, 200, { files: files || [] }, cors);
      }
      if (projectFilesMatch && req.method === 'POST') {
        const input = requireObject(await readJson(req));
        rejectUnknownKeys(input, new Set(['path', 'language', 'sourceCode']));
        if (!validRelativePath(input.path) || !['c', 'cpp', 'python', 'java'].includes(input.language)
          || typeof input.sourceCode !== 'string' || Buffer.byteLength(input.sourceCode, 'utf8') > 100_000) {
          throw Object.assign(new Error('Provide a safe relative path, supported language, and sourceCode up to 100 KB.'), { status: 400, code: 'invalid_file' });
        }
        const rows = await db.insert('coding_files', { project_id: projectFilesMatch[1], path: input.path.trim(), language: input.language, source_code: input.sourceCode }, token);
        return json(res, 201, { file: rows?.[0] || null }, cors);
      }
      const fileMatch = url.pathname.match(/^\/api\/v1\/workspace\/files\/([0-9a-f-]+)$/i);
      if (fileMatch && !validUuid(fileMatch[1])) throw Object.assign(new Error('Invalid file ID.'), { status: 400, code: 'invalid_file_id' });
      if (fileMatch && req.method === 'PATCH') {
        const input = requireObject(await readJson(req));
        rejectUnknownKeys(input, new Set(['path', 'language', 'sourceCode']));
        if (!Object.keys(input).length) throw Object.assign(new Error('Provide at least one file field to update.'), { status: 400, code: 'invalid_file' });
        const update = {};
        if ('path' in input) { if (!validRelativePath(input.path)) throw Object.assign(new Error('path must be a safe relative path.'), { status: 400, code: 'invalid_file' }); update.path = input.path.trim(); }
        if ('language' in input) { if (!['c', 'cpp', 'python', 'java'].includes(input.language)) throw Object.assign(new Error('Unsupported file language.'), { status: 400, code: 'invalid_file' }); update.language = input.language; }
        if ('sourceCode' in input) { if (typeof input.sourceCode !== 'string' || Buffer.byteLength(input.sourceCode, 'utf8') > 100_000) throw Object.assign(new Error('sourceCode must be text up to 100 KB.'), { status: 400, code: 'invalid_file' }); update.source_code = input.sourceCode; }
        update.updated_at = new Date(now()).toISOString();
        const rows = await db.patch('coding_files', `id=eq.${fileMatch[1]}`, update, token);
        if (!rows?.[0]) throw Object.assign(new Error('Workspace file not found.'), { status: 404, code: 'not_found' });
        return json(res, 200, { file: rows[0] }, cors);
      }
      if (fileMatch && req.method === 'DELETE') {
        const rows = await db.select('coding_files', `select=id&id=eq.${fileMatch[1]}&limit=1`, token);
        if (!rows?.[0]) throw Object.assign(new Error('Workspace file not found.'), { status: 404, code: 'not_found' });
        await db.delete('coding_files', `id=eq.${fileMatch[1]}`, token);
        return json(res, 200, { deleted: true }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/programs') {
        const rows = await db.select('saved_programs', `select=id,title,language,lesson_id,created_at,updated_at&order=updated_at.desc&limit=100`, token);
        return json(res, 200, { programs: rows || [] }, cors);
      }
      const programMatch = url.pathname.match(/^\/api\/v1\/programs\/([0-9a-f-]+)$/i);
      if (programMatch && !validUuid(programMatch[1])) throw Object.assign(new Error('Invalid program ID.'), { status: 400, code: 'invalid_program_id' });
      if (req.method === 'GET' && programMatch) {
        const rows = await db.select('saved_programs', `select=id,title,language,lesson_id,source_code,created_at,updated_at&id=eq.${programMatch[1]}&limit=1`, token);
        if (!rows?.[0]) throw Object.assign(new Error('Saved program not found.'), { status: 404, code: 'not_found' });
        return json(res, 200, { program: rows[0] }, cors);
      }
      if (req.method === 'PATCH' && programMatch) {
        const input = requireObject(await readJson(req)); const allowed = new Set(['title', 'sourceCode', 'language']);
        rejectUnknownKeys(input, allowed);
        if (!Object.keys(input).length) throw Object.assign(new Error('Provide at least one program field to update.'), { status: 400, code: 'invalid_program' });
        const update = {};
        if ('title' in input) { const title = decodeName(input.title); if (!title) throw Object.assign(new Error('title must contain 1–60 characters.'), { status: 400, code: 'invalid_program' }); update.title = title; }
        if ('sourceCode' in input) { if (typeof input.sourceCode !== 'string' || Buffer.byteLength(input.sourceCode, 'utf8') > 100_000) throw Object.assign(new Error('sourceCode must be text up to 100 KB.'), { status: 400, code: 'invalid_program' }); update.source_code = input.sourceCode; }
        if ('language' in input) { if (!['c', 'cpp', 'python', 'java'].includes(input.language)) throw Object.assign(new Error('Unsupported language.'), { status: 400, code: 'invalid_program' }); update.language = input.language; }
        update.updated_at = new Date(now()).toISOString();
        const rows = await db.patch('saved_programs', `id=eq.${programMatch[1]}`, update, token);
        if (!rows?.[0]) throw Object.assign(new Error('Saved program not found.'), { status: 404, code: 'not_found' });
        return json(res, 200, { program: rows[0] }, cors);
      }
      if (req.method === 'DELETE' && programMatch) {
        await db.delete('saved_programs', `id=eq.${programMatch[1]}`, token);
        return json(res, 200, { deleted: true }, cors);
      }
      if (req.method === 'POST' && url.pathname === '/api/v1/programs') {
        const input = requireObject(await readJson(req)); const title = decodeName(input.title);
        rejectUnknownKeys(input, new Set(['title', 'sourceCode', 'language', 'lessonId']));
        if (!title || typeof input.sourceCode !== 'string' || Buffer.byteLength(input.sourceCode, 'utf8') > 100_000 || !['c', 'cpp', 'python', 'java'].includes(input.language)) throw Object.assign(new Error('Provide a valid title, sourceCode (up to 100 KB), and supported language.'), { status: 400, code: 'invalid_program' });
        if (input.lessonId !== undefined && !validUuid(input.lessonId)) throw Object.assign(new Error('lessonId must be a UUID.'), { status: 400, code: 'invalid_program' });
        const row = await db.insert('saved_programs', { user_id: user.id, title, source_code: input.sourceCode, language: input.language, lesson_id: input.lessonId || null }, token);
        return json(res, 201, { program: row?.[0] || null }, cors);
      }
      if (req.method === 'GET' && url.pathname === '/api/v1/admin/status') {
        const admins = await db.select('admin_users', `select=user_id,role&user_id=eq.${user.id}&limit=1`, token);
        return json(res, 200, { isAdmin: Boolean(admins?.length), role: admins?.[0]?.role || null }, cors);
      }
      const adminPath = url.pathname.startsWith('/api/v1/admin/');
      if (adminPath && url.pathname !== '/api/v1/admin/status') {
        const currentAdminRows = await db.select('admin_users', `select=user_id,role&user_id=eq.${user.id}&limit=1`, token);
        const adminRole = currentAdminRows?.[0]?.role || null;
        if (!adminRole) throw Object.assign(new Error('Administrator access is required.'), { status: 403, code: 'admin_required' });

        if (req.method === 'GET' && url.pathname === '/api/v1/admin/curriculum') {
          const [courses, modules, lessons, levels, questions] = await Promise.all([
            db.select('courses', 'select=id,course_key,title,status,course_translations(locale,title,description)&order=course_key.asc', token),
            db.select('modules', 'select=id,course_id,legacy_key,sort_order,title,status,module_translations(locale,title,description)&order=course_id.asc,sort_order.asc', token),
            db.select('lessons', 'select=id,module_id,legacy_key,sort_order,status,lesson_translations(locale,title,content,content_version,updated_at)&order=module_id.asc,sort_order.asc', token),
            db.select('lesson_levels', 'select=id,lesson_id,level_number,title,passing_score&order=lesson_id.asc,level_number.asc', token),
            db.select('questions', 'select=id,level_id,legacy_key,question_type,difficulty,sort_order,question_translations(locale,prompt,explanation),question_options(id,sort_order,question_option_translations(locale,text))&order=level_id.asc,sort_order.asc', token)
          ]);
          return json(res, 200, { courses: courses || [], modules: modules || [], lessons: lessons || [], levels: levels || [], questions: questions || [] }, cors);
        }

        if (req.method === 'GET' && url.pathname === '/api/v1/admin/students') {
          if (adminRole !== 'platform_admin') throw Object.assign(new Error('Platform administrator access is required.'), { status: 403, code: 'platform_admin_required' });
          const rows = await db.select('student_profiles', 'select=user_id,display_name,preferred_locale,created_at,updated_at&order=created_at.desc&limit=100', token);
          return json(res, 200, { students: rows || [] }, cors);
        }
        const studentProgressMatch = url.pathname.match(/^\/api\/v1\/admin\/students\/([0-9a-f-]+)\/progress$/i);
        if (studentProgressMatch && req.method === 'GET') {
          if (adminRole !== 'platform_admin') throw Object.assign(new Error('Platform administrator access is required.'), { status: 403, code: 'platform_admin_required' });
          const studentId = studentProgressMatch[1];
          if (!validUuid(studentId)) throw Object.assign(new Error('Invalid student ID.'), { status: 400, code: 'invalid_student_id' });
          const [profile, courses, modules, lessons, levels, sessions] = await Promise.all([
            db.select('student_profiles', `select=user_id,display_name,preferred_locale,created_at&user_id=eq.${studentId}&limit=1`, token),
            db.select('user_course_progress', `select=course_id,status,started_at,completed_at,updated_at&user_id=eq.${studentId}&order=updated_at.desc&limit=200`, token),
            db.select('user_module_progress', `select=module_id,status,started_at,completed_at,updated_at&user_id=eq.${studentId}&order=updated_at.desc&limit=500`, token),
            db.select('user_lesson_progress', `select=lesson_id,current_level,status,best_score,started_at,completed_at,updated_at&user_id=eq.${studentId}&order=updated_at.desc&limit=500`, token),
            db.select('user_level_progress', `select=level_id,status,best_score,attempts,completed_at,updated_at&user_id=eq.${studentId}&order=updated_at.desc&limit=1000`, token),
            db.select('practice_sessions', `select=id,lesson_id,level_id,status,score,started_at,completed_at&user_id=eq.${studentId}&order=started_at.desc&limit=500`, token)
          ]);
          if (!profile?.[0]) throw Object.assign(new Error('Student not found.'), { status: 404, code: 'not_found' });
          return json(res, 200, { profile: profile[0], progress: { courses: courses || [], modules: modules || [], lessons: lessons || [], levels: levels || [], sessions: sessions || [] } }, cors);
        }

        const statusMatch = url.pathname.match(/^\/api\/v1\/admin\/curriculum\/(course|module|lesson)\/([0-9a-f-]+)\/status$/i);
        if (statusMatch && req.method === 'PATCH') {
          if (adminRole !== 'content_admin' && adminRole !== 'platform_admin') throw Object.assign(new Error('Curriculum administrator access is required.'), { status: 403, code: 'content_admin_required' });
          const [, entityType, entityId] = statusMatch;
          if (!validUuid(entityId)) throw Object.assign(new Error('Invalid curriculum record ID.'), { status: 400, code: 'invalid_curriculum_id' });
          const input = requireObject(await readJson(req));
          rejectUnknownKeys(input, new Set(['status']));
          if (!['draft', 'published', 'archived'].includes(input.status)) throw Object.assign(new Error('status must be draft, published, or archived.'), { status: 400, code: 'invalid_status' });
          const result = await db.rpc('admin_set_curriculum_status', { p_entity_type: entityType.toLowerCase(), p_entity_id: entityId, p_status: input.status }, token);
          return json(res, 200, { result }, cors);
        }

        const contentMatch = url.pathname.match(/^\/api\/v1\/admin\/content\/(course|module|lesson|question|option|hint)\/([0-9a-f-]+)\/([a-z]{2})$/i);
        if (contentMatch && req.method === 'PATCH') {
          const [, kindRaw, recordId, localeRaw] = contentMatch;
          const kind = kindRaw.toLowerCase(); const locale = localeRaw.toLowerCase();
          if (!validUuid(recordId) || !LOCALES.has(locale)) throw Object.assign(new Error('Valid content ID and locale (en, te, or hi) are required.'), { status: 400, code: 'invalid_content_id' });
          const tableByKind = { course: ['course_translations', 'course_id', new Set(['title', 'description'])], module: ['module_translations', 'module_id', new Set(['title', 'description'])], lesson: ['lesson_translations', 'lesson_id', new Set(['title', 'content'])], question: ['question_translations', 'question_id', new Set(['prompt', 'explanation'])], option: ['question_option_translations', 'option_id', new Set(['text'])], hint: ['hints', 'id', new Set(['text'])] };
          const [table, idColumn, allowed] = tableByKind[kind];
          const input = requireObject(await readJson(req));
          rejectUnknownKeys(input, allowed);
          if (!Object.keys(input).length) throw Object.assign(new Error('Provide at least one supported translated content field.'), { status: 400, code: 'invalid_content' });
          const update = {};
          for (const [field, value] of Object.entries(input)) {
            if (field === 'content') {
              if (!value || typeof value !== 'object' || Array.isArray(value) || Buffer.byteLength(JSON.stringify(value), 'utf8') > 100_000) throw Object.assign(new Error('content must be a JSON object up to 100 KB.'), { status: 400, code: 'invalid_content' });
              update.content = value;
            } else if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value, 'utf8') > 20_000) throw Object.assign(new Error(`${field} must be non-empty text up to 20 KB.`), { status: 400, code: 'invalid_content' });
            else update[field] = value.trim();
          }
          if (kind === 'lesson') {
            const existing = await db.select(table, `select=content_version&${idColumn}=eq.${recordId}&locale=eq.${locale}&limit=1`, token);
            if (!existing?.[0]) throw Object.assign(new Error('Translated content record not found.'), { status: 404, code: 'not_found' });
            update.content_version = (existing[0].content_version || 0) + 1;
            update.updated_at = new Date(now()).toISOString();
          }
          const rows = await db.patch(table, `${idColumn}=eq.${recordId}&locale=eq.${locale}`, update, token);
          if (!rows?.length) throw Object.assign(new Error('Translated content record not found.'), { status: 404, code: 'not_found' });
          return json(res, 200, { content: rows[0] }, cors);
        }

        if (req.method === 'GET' && url.pathname === '/api/v1/admin/audit') {
          const entityType = url.searchParams.get('entityType'); const entityId = url.searchParams.get('entityId');
          if (entityType && !/^[a-z_]{1,64}$/.test(entityType)) throw Object.assign(new Error('entityType is invalid.'), { status: 400, code: 'invalid_audit_filter' });
          if (entityId && !validUuid(entityId)) throw Object.assign(new Error('entityId must be a UUID.'), { status: 400, code: 'invalid_audit_filter' });
          const filters = `${entityType ? `&entity_type=eq.${entityType}` : ''}${entityId ? `&entity_id=eq.${entityId}` : ''}`;
          const rows = await db.select('content_versions', `select=id,entity_type,entity_id,version,content,created_by,created_at${filters}&order=created_at.desc&limit=100`, token);
          return json(res, 200, { versions: rows || [] }, cors);
        }
        throw Object.assign(new Error('Administrative route not found.'), { status: 404, code: 'not_found' });
      }
      return json(res, 404, { error: { code: 'not_found', message: 'Route not found.' } }, cors);
    } catch (error) {
      const result = errorPayload(error);
      return json(res, result.status, result.payload, cors);
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const server = createCodelearnServer();
  const port = Number.parseInt(process.env.PORT || '4174', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  server.listen(port, '127.0.0.1', () => process.stdout.write(`Codelearn backend listening at http://127.0.0.1:${port}\n`));
}
