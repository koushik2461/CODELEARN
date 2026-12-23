const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createClient, STORAGE_KEY } = require('../../api-client.js');

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), values };
}
function json(payload, status = 200) { return { status, ok: status >= 200 && status < 300, json: async () => payload }; }

test('registration sends password transiently and does not save it', async () => {
  const storage = memoryStorage(); let sent, requestUrl, requestHeaders;
  const client = createClient({ storage, fetchImpl: async (url, options) => { requestUrl=url; requestHeaders=options.headers; sent = JSON.parse(options.body); return json({ user: { id: 'student' }, session: null }, 201); } });
  await client.signUp({ email: ' student@example.test ', password: ' password-for-test ' });
  assert.equal(sent.email, 'student@example.test');
  assert.equal(sent.password, ' password-for-test ');
  assert.equal(requestUrl, 'http://127.0.0.1:4174/api/v1/auth/signup');
  assert.equal(requestHeaders['content-type'], 'application/json');
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.doesNotMatch(JSON.stringify([...storage.values]), /password-for-test/);
});

test('login stores only the short-lived browser session and refreshes an expired access token once', async () => {
  const storage = memoryStorage(), calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.endsWith('/api/v1/auth/login')) { assert.deepEqual(JSON.parse(options.body), { email:'student@example.test', password:'password-for-test' }); assert.equal(options.headers['content-type'],'application/json'); return json({ session: { accessToken: 'access-old', refreshToken: 'refresh-old' } }); }
    if (url.endsWith('/api/v1/auth/refresh')) return json({ session: { accessToken: 'access-new', refreshToken: 'refresh-new' } });
    if (url.endsWith('/api/v1/session') && options.headers.authorization === 'Bearer access-old') return json({ error: { message: 'expired' } }, 401);
    if (url.endsWith('/api/v1/session')) return json({ user: { id: 'student' } });
    throw new Error(`unexpected ${url}`);
  };
  const client = createClient({ storage, fetchImpl });
  await client.signIn({ email: 'student@example.test', password: 'password-for-test' });
  assert.doesNotMatch(storage.getItem(STORAGE_KEY), /password-for-test/);
  const session = await client.validateSession();
  assert.equal(session.user.id, 'student');
  assert.deepEqual(calls.map(call => new URL(call.url).pathname), ['/api/v1/auth/login', '/api/v1/session', '/api/v1/auth/refresh', '/api/v1/session']);
  assert.equal(client.getSession().accessToken, 'access-new');
});

test('network failures surface a safe optional-backend error without altering local session state', async () => {
  const storage = memoryStorage();
  const client = createClient({ storage, fetchImpl: async () => { throw new Error('network detail'); } });
  await assert.rejects(client.validateSession(), /optional Codelearn backend/);
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('sign out clears the tab session even when the backend is unavailable', async () => {
  const storage = memoryStorage();
  const client = createClient({ storage, fetchImpl: async () => json({ session: { accessToken: 'access', refreshToken: 'refresh' } }) });
  await client.signIn({ email: 'student@example.test', password: 'password-for-test' });
  const broken = createClient({ storage, fetchImpl: async () => { throw new Error('offline'); } });
  await broken.signOut();
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

test('signup requires an explicit credentials object and rejects empty fields', async () => {
  let requestCount = 0;
  const client = createClient({ storage: memoryStorage(), fetchImpl: async () => { requestCount += 1; return json({ user: {}, session: null }, 201); } });
  await assert.rejects(client.signUp({ email: '   ', password: 'valid-password' }), /email and password/);
  await assert.rejects(client.signUp({ email: 'student@example.test', password: '' }), /email and password/);
  await assert.rejects(client.signUp('student@example.test', 'valid-password'), /Credentials must be provided as/);
  assert.equal(requestCount, 0);
});

test('backend unavailable and Supabase unconfigured remain distinct and understandable', async () => {
  const unavailable = createClient({ storage: memoryStorage(), fetchImpl: async () => { throw new Error('network'); } });
  await assert.rejects(unavailable.signUp({ email: 'student@example.test', password: 'valid-password' }), error => error.code === 'backend_unavailable');
  const unconfigured = createClient({ storage: memoryStorage(), fetchImpl: async () => json({ error: { code: 'backend_not_configured', message: 'Supabase is not configured.' } }, 503) });
  await assert.rejects(unconfigured.signUp({ email: 'student@example.test', password: 'valid-password' }), error => error.code === 'backend_not_configured' && /Supabase is not configured/.test(error.message));
});

test('API client exposes guarded admin and queued-code endpoints without changing local session', async () => {
  const storage = memoryStorage(), calls = [];
  const client = createClient({ storage, fetchImpl: async (url, options = {}) => { calls.push({ url, options }); return json({ ok: true }, 200); } });
  client.saveSession({ accessToken: 'access-token', refreshToken: 'refresh-token' });
  await client.adminStatus();
  await client.adminCurriculum();
  await client.adminSetCurriculumStatus('lesson', 'lesson-id', 'published');
  await client.adminUpdateTranslation('lesson', 'lesson-id', 'te', { title: 'పాఠం' });
  await client.adminAudit({ entityType: 'lesson_translation', entityId: 'lesson-id' });
  await client.submitCode('session-id', 'question-id', 'int main(void) { return 0; }');
  assert.deepEqual(calls.map(({ url }) => new URL(url).pathname), [
    '/api/v1/admin/status', '/api/v1/admin/curriculum', '/api/v1/admin/curriculum/lesson/lesson-id/status',
    '/api/v1/admin/content/lesson/lesson-id/te', '/api/v1/admin/audit', '/api/v1/practice-sessions/session-id/submissions'
  ]);
  assert.equal(calls.every(({ options }) => options.headers.authorization === 'Bearer access-token'), true);
  assert.deepEqual(JSON.parse(calls[2].options.body), { status: 'published' });
  assert.deepEqual(JSON.parse(calls[5].options.body), { questionId: 'question-id', language: 'c', sourceCode: 'int main(void) { return 0; }' });
  assert.equal(client.getSession().refreshToken, 'refresh-token');
});

test('frontend keeps one original curriculum with 18 modules and 80 topic placements', () => {
  const html = fs.readFileSync('index.html', 'utf8'), script = fs.readFileSync('script.js', 'utf8');
  assert.ok(html.indexOf('api-client.js') < html.indexOf('script.js'));
  const start = script.indexOf('const curriculum = ['), end = script.indexOf('const localizedCurriculum', start);
  const curriculum = vm.runInNewContext(script.slice(start, end) + '; curriculum');
  assert.equal(curriculum.length, 18);
  assert.equal(curriculum.reduce((count, module) => count + module[2].length, 0), 80);
  assert.match(script, /function renderPractice\(/);
  assert.match(script, /const typingContent =/);
  assert.match(script, /function showLesson\(/);
  assert.doesNotMatch(script, /codelearnApi\.curriculum\(/, 'guest lesson rendering must continue using the existing local curriculum');
  assert.match(script, /setStaticTranslations\(\);renderModules\(\);renderDashboard\(\);/);
});

test('account controls are present once and C and Typing Lab remain in the original document', () => {
  const html = fs.readFileSync('index.html', 'utf8'), script = fs.readFileSync('script.js', 'utf8');
  for (const id of ['accountPanel', 'accountForm', 'accountLoginButton', 'accountSignupButton', 'accountLogoutButton', 'accountSaveProfileButton']) {
    assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) || []).length, 1, `${id} appears once`);
  }
  assert.match(html, /id="cLearningView"/);
  assert.match(html, /id="typingLabView"/);
  assert.match(html, /id="keyboardVisualization"/);
  assert.match(html, /name="email"/);
  assert.match(html, /name="password"/);
  assert.match(script, /form\.elements\.namedItem\("email"\)/);
  assert.match(script, /codelearnApi\.signUp\(\{email,password:submittedPassword\}\)/);
});
