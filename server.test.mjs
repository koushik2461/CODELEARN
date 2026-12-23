import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createCodelearnServer } from '../src/server.mjs';

const userA = '11111111-1111-4111-8111-111111111111';
const userB = '22222222-2222-4222-8222-222222222222';
const lessonA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const lessonB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const questionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const optionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const sessionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const levelId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const workspaceId = '99999999-9999-4999-8999-999999999999';
const projectId = '88888888-8888-4888-8888-888888888888';
const programId = '77777777-7777-4777-8777-777777777777';

function response(data, status = 200) { return new Response(status === 204 || status === 304 ? null : data === null ? '' : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }); }

function makeFetch(calls = []) {
  return async (url, options = {}) => {
    const parsed = new URL(url);
    const token = (options.headers?.authorization || '').replace(/^Bearer\s+/i, '');
    calls.push({ url: parsed, options, token });
    if (parsed.pathname === '/auth/v1/user') {
      if (token === 'invalid' || token === 'expired') return response({ message: 'invalid' }, 401);
      const id = token === 'student-b' ? userB : userA;
      return response({ id, email: `${id}@example.test`, email_confirmed_at: '2026-01-01T00:00:00Z' });
    }
    if (parsed.pathname === '/auth/v1/signup') return response({ user: { id: userA, email: JSON.parse(options.body).email } });
    if (parsed.pathname === '/auth/v1/token' && parsed.searchParams.get('grant_type') === 'password') return response({ access_token: 'access-test-token', refresh_token: 'refresh-test-token', expires_in: 3600, token_type: 'bearer', user: { id: userA, email: 'learner@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' } });
    if (parsed.pathname === '/auth/v1/token' && parsed.searchParams.get('grant_type') === 'refresh_token') return response({ access_token: 'renewed-access-token', refresh_token: 'renewed-refresh-token', expires_in: 3600, token_type: 'bearer', user: { id: userA, email: 'learner@example.test' } });
    if (parsed.pathname === '/auth/v1/logout') return response(null, 204);
    if (parsed.pathname === '/rest/v1/rpc/start_lesson_session') return response({ id: sessionId, lessonId: lessonA, levelId, levelNumber: 1, status: 'active' });
    if (parsed.pathname === '/rest/v1/rpc/submit_question_attempt') return response({ correct: true, explanation: 'Correct for this test.', levelScore: 100, levelFinished: true, levelPassed: true });
    if (parsed.pathname === '/rest/v1/rpc/finalize_practice_session') return response({ readyToFinalize: true, sessionCompleted: true, levelPassed: true, levelScore: 100 });
    if (parsed.pathname === '/rest/v1/rpc/abandon_practice_session') return response({ id: sessionId, status: 'abandoned' });
    if (parsed.pathname === '/rest/v1/rpc/queue_code_submission') return response({ submissionId: programId, status: 'queued', evaluationAvailable: false });
    if (parsed.pathname === '/rest/v1/lesson_levels') return response([{ id: levelId }]);
    if (parsed.pathname === '/rest/v1/questions') return response([{ id: questionId, question_type: 'multiple_choice', difficulty: 'Easy', sort_order: 1, question_translations: [{ prompt: 'Question?', locale: 'en' }], question_options: [{ id: optionId, sort_order: 1, question_option_translations: [{ text: 'Choice', locale: 'en' }] }] }]);
    if (parsed.pathname === '/rest/v1/student_profiles' && options.method === 'PATCH') return response([{ user_id: userA, display_name: 'Learner', preferred_locale: 'te' }]);
    if (parsed.pathname === '/rest/v1/student_profiles') return response([{ user_id: parsed.searchParams.get('user_id')?.replace('eq.', '') || (token === 'student-b' ? userB : userA), display_name: null, preferred_locale: 'en' }]);
    if (parsed.pathname === '/rest/v1/user_lesson_progress') return response([{ lesson_id: parsed.searchParams.get('lesson_id')?.replace('eq.', '') || lessonA, current_level: 1, status: 'in_progress', best_score: 0 }]);
    if (parsed.pathname === '/rest/v1/admin_users') return response(token === 'admin-token' ? [{ user_id: userA, role: 'content_admin' }] : token === 'platform-admin-token' ? [{ user_id: userA, role: 'platform_admin' }] : []);
    if (parsed.pathname === '/rest/v1/rpc/admin_set_curriculum_status') return response({ entityType: JSON.parse(options.body).p_entity_type, entityId: JSON.parse(options.body).p_entity_id, status: JSON.parse(options.body).p_status });
    if (/\/rest\/v1\/(course_translations|module_translations|lesson_translations|question_translations|question_option_translations|hints)$/.test(parsed.pathname) && options.method === 'PATCH') return response([{ locale: 'en', ...JSON.parse(options.body) }]);
    if (parsed.pathname === '/rest/v1/coding_workspaces') return response([{ id: workspaceId }]);
    if (parsed.pathname === '/rest/v1/coding_projects' && options.method === 'POST') return response([{ id: projectId, ...JSON.parse(options.body) }]);
    if (parsed.pathname === '/rest/v1/coding_files' && options.method === 'POST') return response([{ id: '66666666-6666-4666-8666-666666666666', ...JSON.parse(options.body) }]);
    if (parsed.pathname === '/rest/v1/coding_files' && options.method === 'PATCH') return response([{ id: '66666666-6666-4666-8666-666666666666', ...JSON.parse(options.body) }]);
    if (parsed.pathname === '/rest/v1/practice_sessions') return response(token === 'student-b' ? [{ id: sessionId, user_id: userB, status: 'active' }] : []);
    if (parsed.pathname === '/rest/v1/submissions') return response(token === 'student-b' ? [{ id: '55555555-5555-4555-8555-555555555555', user_id: userB, status: 'accepted' }] : []);
    if (parsed.pathname === '/rest/v1/saved_programs' && options.method === 'POST') return response([{ id: programId, ...JSON.parse(options.body) }]);
    return response([]);
  };
}

async function withServer(t, options = {}) {
  const server = createCodelearnServer({ env: options.env || { SUPABASE_URL: 'https://codelearn.test', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }, fetchImpl: options.fetchImpl || makeFetch(options.calls), rateLimit: options.rateLimit });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port, address } = server.address();
  assert.equal(address, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { server, port };
}

async function call(target, path, { method = 'GET', token, body, rawBody, headers = {} } = {}) {
  const responseHeaders = { ...headers };
  if (token) responseHeaders.authorization = `Bearer ${token}`;
  if (body !== undefined) responseHeaders['content-type'] = 'application/json';
  const requestBody = rawBody !== undefined ? [Buffer.from(rawBody)] : body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  const req = Object.assign(Readable.from(requestBody), { method, url: path, headers: responseHeaders, socket: { remoteAddress: '127.0.0.1' } });
  let finish;
  const ended = new Promise((resolve) => { finish = resolve; });
  const chunks = [];
  const res = {
    statusCode: 200, headers: {},
    writeHead(status, values = {}) { this.statusCode = status; Object.assign(this.headers, values); },
    end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); finish(); }
  };
  target.server.emit('request', req, res);
  await ended;
  const text = Buffer.concat(chunks).toString('utf8');
  return { status: res.statusCode, payload: text ? JSON.parse(text) : null, headers: new Headers(res.headers) };
}

test('health is available and the server binds only to loopback', async (t) => {
  const target = await withServer(t, { env: {} });
  const result = await call(target, '/health');
  assert.equal(result.status, 200);
  assert.equal(result.payload.status, 'ok');
  assert.equal(result.payload.supabaseConfigured, false);
  assert.equal(result.payload.compiler, 'not_configured');
  assert.deepEqual(result.payload.configuration, { urlPresent: false, urlValid: false, keyPresent: false, keyPrivileged: false, configured: false });
});

test('health reports Supabase configuration only when a valid URL and non-privileged key exist at startup', async (t) => {
  const valid = await withServer(t, { env: {
    SUPABASE_URL: 'https://qcydhwmnobennjhopvvs.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dummy_test_key'
  } });
  const validHealth = (await call(valid, '/health')).payload;
  assert.equal(validHealth.supabaseConfigured, true);
  assert.deepEqual(validHealth.configuration, { urlPresent: true, urlValid: true, keyPresent: true, keyPrivileged: false, configured: true });
  assert.doesNotMatch(JSON.stringify(validHealth), /sb_publishable_dummy_test_key|qcydhwmnobennjhopvvs\.supabase\.co/);

  const missingUrl = await withServer(t, { env: { SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dummy_test_key' } });
  assert.deepEqual((await call(missingUrl, '/health')).payload.configuration, { urlPresent: false, urlValid: false, keyPresent: true, keyPrivileged: false, configured: false });

  const missingKey = await withServer(t, { env: { SUPABASE_URL: 'https://qcydhwmnobennjhopvvs.supabase.co' } });
  assert.deepEqual((await call(missingKey, '/health')).payload.configuration, { urlPresent: true, urlValid: true, keyPresent: false, keyPrivileged: false, configured: false });

  const invalidUrl = await withServer(t, { env: { SUPABASE_URL: 'file://qcydhwmnobennjhopvvs.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_dummy_test_key' } });
  assert.deepEqual((await call(invalidUrl, '/health')).payload.configuration, { urlPresent: true, urlValid: false, keyPresent: true, keyPrivileged: false, configured: false });

  const secretKey = await withServer(t, { env: { SUPABASE_URL: 'https://qcydhwmnobennjhopvvs.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_secret_dummy_test_key' } });
  assert.deepEqual((await call(secretKey, '/health')).payload.configuration, { urlPresent: true, urlValid: true, keyPresent: true, keyPrivileged: true, configured: false });

  const serviceRoleKey = `header.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.signature`;
  const privilegedJwt = await withServer(t, { env: { SUPABASE_URL: 'https://qcydhwmnobennjhopvvs.supabase.co', SUPABASE_PUBLISHABLE_KEY: serviceRoleKey } });
  assert.deepEqual((await call(privilegedJwt, '/health')).payload.configuration, { urlPresent: true, urlValid: true, keyPresent: true, keyPrivileged: true, configured: false });
});

test('server configuration is a startup snapshot and takes effect after restart', async (t) => {
  const env = {};
  const startedWithoutConfig = await withServer(t, { env });
  env.SUPABASE_URL = 'https://qcydhwmnobennjhopvvs.supabase.co';
  env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_dummy_test_key';
  assert.equal((await call(startedWithoutConfig, '/health')).payload.supabaseConfigured, false);

  const restartedWithConfig = await withServer(t, { env });
  assert.equal((await call(restartedWithConfig, '/health')).payload.supabaseConfigured, true);
});

test('protected APIs reject missing or invalid sessions', async (t) => {
  const target = await withServer(t, { fetchImpl: makeFetch() });
  assert.equal((await call(target, '/api/v1/session')).status, 401);
  assert.equal((await call(target, '/api/v1/session', { token: 'invalid' })).status, 401);
  assert.equal((await call(target, '/api/v1/session', { token: 'expired' })).status, 401);
  const valid = await call(target, '/api/v1/session', { token: 'student-a' });
  assert.equal(valid.status, 200);
  assert.equal(valid.payload.user.id, userA);
});

test('Supabase Auth proxy validates and forwards registration, login, refresh, and logout without echoing passwords', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const signup = await call(target, '/api/v1/auth/signup', { method: 'POST', body: { email: 'new@example.test', password: 'safe-password-1' } });
  assert.equal(signup.status, 201);
  assert.equal(signup.payload.session, null);
  assert.equal(signup.payload.user.email, 'new@example.test');
  assert.doesNotMatch(JSON.stringify(signup.payload), /safe-password-1/);
  const invalid = await call(target, '/api/v1/auth/login', { method: 'POST', body: { email: 'bad', password: 'short' } });
  assert.equal(invalid.status, 400);
  const shortSignup = await call(target, '/api/v1/auth/signup', { method: 'POST', body: { email: 'new@example.test', password: '123456' } });
  assert.equal(shortSignup.status, 400);
  const existingShortPassword = await call(target, '/api/v1/auth/login', { method: 'POST', body: { email: 'learner@example.test', password: '123456' } });
  assert.equal(existingShortPassword.status, 200);
  const login = await call(target, '/api/v1/auth/login', { method: 'POST', body: { email: 'learner@example.test', password: 'safe-password-1' } });
  assert.equal(login.status, 200);
  assert.equal(login.payload.session.accessToken, 'access-test-token');
  assert.equal(login.payload.session.refreshToken, 'refresh-test-token');
  const refresh = await call(target, '/api/v1/auth/refresh', { method: 'POST', body: { refreshToken: 'refresh-test-token' } });
  assert.equal(refresh.payload.session.accessToken, 'renewed-access-token');
  const logout = await call(target, '/api/v1/auth/logout', { method: 'POST', token: 'student-a', body: {} });
  assert.equal(logout.status, 200);
  assert.equal(logout.payload.signedOut, true);
  const loginCall = calls.find((entry) => entry.url.pathname === '/auth/v1/token' && entry.url.searchParams.get('grant_type') === 'password' && JSON.parse(entry.options.body).password === 'safe-password-1');
  assert.deepEqual(JSON.parse(loginCall.options.body), { email: 'learner@example.test', password: 'safe-password-1' });
  assert.ok(!calls.some((entry) => entry.url.pathname.startsWith('/rest/v1/') && JSON.stringify(entry.options.body || {}).includes('safe-password-1')));
});

test('authentication endpoints have a separate per-address rate limit', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const result = await call(target, '/api/v1/auth/login', { method: 'POST', body: { email: 'learner@example.test', password: 'safe-password-1' } });
    assert.equal(result.status, 200);
  }
  const blocked = await call(target, '/api/v1/auth/login', { method: 'POST', body: { email: 'learner@example.test', password: 'safe-password-1' } });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal(calls.filter((entry) => entry.url.pathname === '/auth/v1/token').length, 10);
});

test('profile input is restricted and identity comes from the verified session', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const update = await call(target, '/api/v1/me', { method: 'PATCH', token: 'student-a', body: { displayName: 'Learner', preferredLocale: 'te' } });
  assert.equal(update.status, 200);
  assert.equal(update.payload.profile.user_id, userA);
  const dbCall = calls.find((entry) => entry.url.pathname === '/rest/v1/student_profiles' && entry.options.method === 'PATCH');
  assert.match(dbCall.url.search, new RegExp(`user_id=eq\\.${userA}`));
  const patchedProfile = JSON.parse(dbCall.options.body);
  assert.equal(patchedProfile.display_name, 'Learner');
  assert.equal(patchedProfile.preferred_locale, 'te');
});

test('profile rejects unknown fields and malformed JSON', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const forged = await call(target, '/api/v1/me', { method: 'PATCH', token: 'student-a', body: { user_id: userB, displayName: 'No' } });
  assert.equal(forged.status, 400);
  const invalidLocale = await call(target, '/api/v1/me', { method: 'PATCH', token: 'student-a', body: { preferredLocale: 'fr' } });
  assert.equal(invalidLocale.status, 400);
  const malformed = await call(target, '/api/v1/me', { method: 'PATCH', token: 'student-a', rawBody: '{' });
  assert.equal(malformed.status, 400);
});

test('progress filters are always scoped to the verified student and lesson', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const a = await call(target, `/api/v1/me/progress?lessonId=${lessonA}`, { token: 'student-a' });
  const b = await call(target, `/api/v1/me/progress?lessonId=${lessonB}`, { token: 'student-b' });
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const progressCalls = calls.filter((entry) => entry.url.pathname === '/rest/v1/user_lesson_progress');
  assert.match(progressCalls[0].url.search, new RegExp(`user_id=eq\\.${userA}`));
  assert.match(progressCalls[0].url.search, new RegExp(`lesson_id=eq\\.${lessonA}`));
  assert.match(progressCalls[1].url.search, new RegExp(`user_id=eq\\.${userB}`));
  assert.match(progressCalls[1].url.search, new RegExp(`lesson_id=eq\\.${lessonB}`));
});

test('progress summary loads each progress level for only the verified student', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const result = await call(target, '/api/v1/me/progress/summary', { token: 'student-b' });
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.payload.progress).sort(), ['courses', 'lessons', 'levels', 'modules', 'sessions']);
  const scoped = calls.filter((entry) => /\/rest\/v1\/(user_course_progress|user_module_progress|user_lesson_progress|user_level_progress|practice_sessions)$/.test(entry.url.pathname));
  assert.equal(scoped.length, 5);
  assert.ok(scoped.every((entry) => entry.url.search.includes(`user_id=eq.${userB}`) && entry.token === 'student-b'));
});

test('curriculum catalog requires a verified user and omits lesson bodies and answer data', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  assert.equal((await call(target, '/api/v1/curriculum')).status, 401);
  assert.equal(calls.length, 0, 'anonymous API request must not contact Supabase Auth or PostgREST');
  const result = await call(target, '/api/v1/curriculum', { token: 'student-a' });
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.payload).sort(), ['courses', 'lessons', 'levels', 'modules']);
  assert.doesNotMatch(JSON.stringify(result.payload), /content|correct_option|hidden_test|answer_key/i);
  const curriculumQueries = calls.filter(entry => /^\/rest\/v1\/(courses|modules|lessons|lesson_levels)$/.test(entry.url.pathname));
  assert.equal(curriculumQueries.length, 4);
  assert.ok(curriculumQueries.every(entry => entry.token === 'student-a'), 'verified learner token must be forwarded to each curriculum query');
  const authCheck = calls.find(entry => entry.url.pathname === '/auth/v1/user');
  assert.equal(authCheck.token, 'student-a');
  const lessonQuery = calls.find(entry => entry.url.pathname === '/rest/v1/lessons');
  assert.ok(lessonQuery);
  assert.doesNotMatch(lessonQuery.url.search, /[,(]content[,&)]/i);
  assert.equal(lessonQuery.token, 'student-a');
});

test('session and answer writes reject client score or completion claims', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const forged = await call(target, '/api/v1/practice-sessions', { method: 'POST', token: 'student-a', body: { lessonId: lessonA, levelNumber: 1, score: 100, completed: true } });
  assert.equal(forged.status, 400);
  const started = await call(target, '/api/v1/practice-sessions', { method: 'POST', token: 'student-a', body: { lessonId: lessonA, levelNumber: 1 } });
  assert.equal(started.status, 201);
  const rpcStart = calls.find((entry) => entry.url.pathname.endsWith('/rpc/start_lesson_session'));
  assert.deepEqual(JSON.parse(rpcStart.options.body), { p_lesson_id: lessonA, p_level_number: 1 });
  const attempt = await call(target, `/api/v1/practice-sessions/${sessionId}/attempts`, { method: 'POST', token: 'student-a', body: { questionId, selectedOptionId: optionId, locale: 'en', correct: true } });
  assert.equal(attempt.status, 400);
  const validAttempt = await call(target, `/api/v1/practice-sessions/${sessionId}/attempts`, { method: 'POST', token: 'student-a', body: { questionId, selectedOptionId: optionId, locale: 'en' } });
  assert.equal(validAttempt.status, 200);
  assert.equal(validAttempt.payload.result.levelPassed, true);
  const rpcAttempt = calls.find((entry) => entry.url.pathname.endsWith('/rpc/submit_question_attempt'));
  assert.deepEqual(JSON.parse(rpcAttempt.options.body), { p_session_id: sessionId, p_question_id: questionId, p_selected_option_id: optionId, p_locale: 'en' });
});

test('session finalize and abandon routes accept no client completion claims and call owner-scoped RPCs', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const forged = await call(target, `/api/v1/practice-sessions/${sessionId}/finalize`, { method: 'POST', token: 'student-a', body: { score: 100 } });
  assert.equal(forged.status, 400);
  const finalized = await call(target, `/api/v1/practice-sessions/${sessionId}/finalize`, { method: 'POST', token: 'student-a', body: {} });
  assert.equal(finalized.status, 200);
  assert.equal(finalized.payload.result.sessionCompleted, true);
  const abandoned = await call(target, `/api/v1/practice-sessions/${sessionId}/abandon`, { method: 'POST', token: 'student-b', body: {} });
  assert.equal(abandoned.status, 200);
  const rpcCalls = calls.filter((entry) => entry.url.pathname.endsWith('/rpc/finalize_practice_session') || entry.url.pathname.endsWith('/rpc/abandon_practice_session'));
  assert.equal(rpcCalls.length, 2);
  assert.deepEqual(JSON.parse(rpcCalls[0].options.body), { p_session_id: sessionId });
  assert.equal(rpcCalls[0].token, 'student-a');
  assert.equal(rpcCalls[1].token, 'student-b');
});

test('code submissions are validated and queued without claiming execution', async (t) => {
  const calls = []; const target = await withServer(t, { calls });
  const result = await call(target, `/api/v1/practice-sessions/${sessionId}/submissions`, { method: 'POST', token: 'student-a', body: { questionId, language: 'c', sourceCode: 'int main(void) { return 0; }' } });
  assert.equal(result.status, 202);
  assert.equal(result.payload.submission.status, 'queued');
  assert.match(result.payload.message, /not been run/);
  const rpc = calls.find(({ url }) => url.pathname === '/rest/v1/rpc/queue_code_submission');
  assert.equal(rpc.token, 'student-a');
  assert.deepEqual(JSON.parse(rpc.options.body), { p_session_id: sessionId, p_question_id: questionId, p_language: 'c', p_source_code: 'int main(void) { return 0; }' });
  assert.equal((await call(target, `/api/v1/practice-sessions/${sessionId}/submissions`, { method: 'POST', token: 'student-a', body: { questionId, language: 'python', sourceCode: 'print(1)' } })).status, 400);
  assert.equal((await call(target, `/api/v1/practice-sessions/${sessionId}/submissions`, { method: 'POST', token: 'student-a', body: { questionId, language: 'c', sourceCode: '   ' } })).status, 400);
  assert.equal((await call(target, `/api/v1/practice-sessions/${sessionId}/submissions`, { method: 'POST', token: 'student-a', body: { questionId, language: 'c', sourceCode: 'x'.repeat(100_001) } })).status, 400);
});

test('session and submission history reads are scoped to the verified student', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const session = await call(target, `/api/v1/practice-sessions/${sessionId}`, { token: 'student-b' });
  assert.equal(session.status, 200);
  const wrongOwner = await call(target, `/api/v1/practice-sessions/${sessionId}`, { token: 'student-a' });
  assert.equal(wrongOwner.status, 404);
  const history = await call(target, '/api/v1/submissions', { token: 'student-b' });
  assert.equal(history.status, 200);
  const sessionQuery = calls.find((entry) => entry.url.pathname === '/rest/v1/practice_sessions');
  const submissionsQuery = calls.find((entry) => entry.url.pathname === '/rest/v1/submissions');
  assert.ok(sessionQuery.url.search.includes(`user_id=eq.${userB}`));
  assert.ok(submissionsQuery.url.search.includes(`user_id=eq.${userB}`));
  assert.equal(sessionQuery.token, 'student-b');
  assert.equal(submissionsQuery.token, 'student-b');
});

test('database practice quota SQLSTATE maps to HTTP 429 without leaking database details', async (t) => {
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/auth/v1/user') return response({ id: userA });
    if (parsed.pathname === '/rest/v1/rpc/start_lesson_session') return response({ code: 'P0001', message: 'private database detail', details: 'not for client' }, 400);
    return response([]);
  };
  const target = await withServer(t, { fetchImpl });
  const result = await call(target, '/api/v1/practice-sessions', { method: 'POST', token: 'student-a', body: { lessonId: lessonA, levelNumber: 1 } });
  assert.equal(result.status, 429);
  assert.equal(result.payload.error.code, 'practice_limit_reached');
  assert.doesNotMatch(JSON.stringify(result.payload), /private database detail|not for client/);
});

test('question API response does not expose correctness data', async (t) => {
  const target = await withServer(t, { fetchImpl: makeFetch() });
  const result = await call(target, `/api/v1/lessons/${lessonA}/levels/1/questions?locale=en`, { token: 'student-a' });
  assert.equal(result.status, 200);
  assert.equal(result.payload.questions[0].prompt, 'Question?');
  assert.deepEqual(result.payload.questions[0].options.map((option) => option.text), ['Choice']);
  assert.equal(JSON.stringify(result.payload).includes('correct_option_id'), false);
  assert.equal('explanation' in result.payload.questions[0], false);
});

test('workspace and saved-program creation use only the authenticated account identity', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const project = await call(target, '/api/v1/workspace/projects', { method: 'POST', token: 'student-b', body: { name: 'Practice' } });
  assert.equal(project.status, 201);
  const projectRequest = calls.find((entry) => entry.url.pathname === '/rest/v1/coding_projects');
  assert.deepEqual(JSON.parse(projectRequest.options.body), { workspace_id: workspaceId, name: 'Practice' });
  const program = await call(target, '/api/v1/programs', { method: 'POST', token: 'student-b', body: { title: 'Hello', language: 'c', sourceCode: 'int main(void) { return 0; }' } });
  assert.equal(program.status, 201);
  const savedRequest = calls.find((entry) => entry.url.pathname === '/rest/v1/saved_programs');
  assert.equal(JSON.parse(savedRequest.options.body).user_id, userB);
  assert.equal(JSON.parse(savedRequest.options.body).source_code, 'int main(void) { return 0; }');
});

test('workspace files validate paths and use the caller token so RLS enforces project ownership', async (t) => {
  const calls = [];
  const target = await withServer(t, { calls, fetchImpl: makeFetch(calls) });
  const badPath = await call(target, `/api/v1/workspace/projects/${projectId}/files`, { method: 'POST', token: 'student-b', body: { path: '../secret.c', language: 'c', sourceCode: 'int main(void) { return 0; }' } });
  assert.equal(badPath.status, 400);
  const created = await call(target, `/api/v1/workspace/projects/${projectId}/files`, { method: 'POST', token: 'student-b', body: { path: 'src/main.c', language: 'c', sourceCode: 'int main(void) { return 0; }' } });
  assert.equal(created.status, 201);
  const insert = calls.find((entry) => entry.url.pathname === '/rest/v1/coding_files' && entry.options.method === 'POST');
  assert.equal(insert.token, 'student-b');
  assert.deepEqual(JSON.parse(insert.options.body), { project_id: projectId, path: 'src/main.c', language: 'c', source_code: 'int main(void) { return 0; }' });
  const list = await call(target, `/api/v1/workspace/projects/${projectId}/files`, { token: 'student-a' });
  assert.equal(list.status, 200);
  const listCall = calls.find((entry) => entry.url.pathname === '/rest/v1/coding_files' && entry.options.method === 'GET');
  assert.equal(listCall.token, 'student-a');
  assert.match(listCall.url.search, new RegExp(`project_id=eq\\.${projectId}`));
});

test('ordinary students cannot obtain an admin role from their profile', async (t) => {
  const target = await withServer(t, { fetchImpl: makeFetch() });
  const result = await call(target, '/api/v1/admin/status', { token: 'student-a' });
  assert.equal(result.status, 200);
  assert.equal(result.payload.isAdmin, false);
  assert.equal(result.payload.role, null);
});

test('admin routes enforce roles and provide limited curriculum inspection', async (t) => {
  const calls = []; const target = await withServer(t, { calls });
  const denied = await call(target, '/api/v1/admin/curriculum', { token: 'student-a' });
  assert.equal(denied.status, 403);
  const allowed = await call(target, '/api/v1/admin/curriculum', { token: 'admin-token' });
  assert.equal(allowed.status, 200);
  assert.deepEqual(Object.keys(allowed.payload).sort(), ['courses', 'lessons', 'levels', 'modules', 'questions']);
  const queries = calls.filter(({ url }) => url.pathname.startsWith('/rest/v1/') && url.pathname !== '/rest/v1/admin_users');
  assert.ok(queries.some(({ url }) => url.pathname === '/rest/v1/questions' && !url.search.includes('answer')));
  const studentListDenied = await call(target, '/api/v1/admin/students', { token: 'admin-token' });
  assert.equal(studentListDenied.status, 403);
});

test('admin publication changes use the protected status RPC and verified token', async (t) => {
  const calls = []; const target = await withServer(t, { calls });
  const responseValue = await call(target, `/api/v1/admin/curriculum/lesson/${lessonA}/status`, { method: 'PATCH', token: 'admin-token', body: { status: 'published' } });
  assert.equal(responseValue.status, 200);
  const rpc = calls.find(({ url }) => url.pathname === '/rest/v1/rpc/admin_set_curriculum_status');
  assert.equal(rpc.token, 'admin-token');
  assert.deepEqual(JSON.parse(rpc.options.body), { p_entity_type: 'lesson', p_entity_id: lessonA, p_status: 'published' });
  const invalid = await call(target, `/api/v1/admin/curriculum/lesson/${lessonA}/status`, { method: 'PATCH', token: 'admin-token', body: { status: 'published', userId: userB } });
  assert.equal(invalid.status, 400);
});

test('admin translation edits are field-limited and use the user-scoped token', async (t) => {
  const calls = []; const target = await withServer(t, { calls });
  const edited = await call(target, `/api/v1/admin/content/question/${questionId}/en`, { method: 'PATCH', token: 'admin-token', body: { prompt: 'Updated prompt' } });
  assert.equal(edited.status, 200);
  const patch = calls.find(({ url }) => url.pathname === '/rest/v1/question_translations' && url.searchParams.get('question_id') === `eq.${questionId}`);
  assert.equal(patch.token, 'admin-token');
  assert.deepEqual(JSON.parse(patch.options.body), { prompt: 'Updated prompt' });
  const unsafe = await call(target, `/api/v1/admin/content/question/${questionId}/en`, { method: 'PATCH', token: 'admin-token', body: { prompt: 'x', correctOptionId: optionId } });
  assert.equal(unsafe.status, 400);
});

test('only platform administrators can inspect student listings and progress', async (t) => {
  const calls = []; const target = await withServer(t, { calls });
  assert.equal((await call(target, '/api/v1/admin/students', { token: 'admin-token' })).status, 403);
  const result = await call(target, `/api/v1/admin/students/${userB}/progress`, { token: 'platform-admin-token' });
  assert.equal(result.status, 200);
  const profileQuery = calls.find(({ url }) => url.pathname === '/rest/v1/student_profiles' && url.searchParams.get('user_id') === `eq.${userB}`);
  assert.ok(profileQuery);
  assert.equal(profileQuery.token, 'platform-admin-token');
});

test('unconfigured database routes fail safely and origins are restricted', async (t) => {
  const target = await withServer(t, { env: {} });
  const missingConfig = await call(target, '/api/v1/session', { token: 'any' });
  assert.equal(missingConfig.status, 503);
  const missingAuthConfig = await call(target, '/api/v1/auth/login', { method: 'POST', body: { email: 'learner@example.test', password: 'safe-password-1' } });
  assert.equal(missingAuthConfig.status, 503);
  const blockedOrigin = await call(target, '/health', { headers: { origin: 'https://unexpected.example' } });
  assert.equal(blockedOrigin.status, 403);
  const secretLikeKey = await withServer(t, { env: { SUPABASE_URL: 'https://codelearn.test', SUPABASE_PUBLISHABLE_KEY: 'sb_secret_never-use-this' } });
  const secretStatus = await call(secretLikeKey, '/health');
  assert.equal(secretStatus.payload.supabaseConfigured, false);
});

test('request bodies above the configured limit are rejected', async (t) => {
  const target = await withServer(t, { fetchImpl: makeFetch() });
  const tooLarge = await call(target, '/api/v1/workspace/projects', { method: 'POST', token: 'student-a', rawBody: `"${'x'.repeat(128 * 1024)}"` });
  assert.equal(tooLarge.status, 413);
});

test('local request rate limit returns 429 after configured threshold', async (t) => {
  const target = await withServer(t, { rateLimit: { maxRequests: 1, windowMs: 60_000 } });
  assert.equal((await call(target, '/health')).status, 200);
  const limited = await call(target, '/health');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});

