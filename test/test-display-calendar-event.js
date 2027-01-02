/**
 * Test: a paired wall display creates a calendar event for a chosen person (#4280)
 *
 * Purpose: the third display write route, on top of ticking off a task and
 * requesting a redemption (test-display-actions.js). Measures:
 *   - off (the default) answers 403, same as before this feature existed;
 *   - on, a minimal payload creates an event, household-visible, in the chosen
 *     person's name;
 *   - the chosen person must be a household member with calendar write access -
 *     a guest, a housekeeping worker ("helper") and another display are refused;
 *   - every field outside title/start_datetime/all_day/assigned_to is refused
 *     with its own name, not silently dropped;
 *   - no other calendar write route opens for a display.
 *
 * Same harness as test-display-actions.js and the same reason: the permission
 * lives in the real gates of server/index.js, not in a router a test builds itself.
 *
 * Run: node --test test/test-display-calendar-event.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { startTestServer, cookieHeader } from './server-ready.js';

const { baseUrl: BASE } = await startTestServer({
  name: 'display-calendar-event',
  env: {
    SESSION_SECRET: 'test-display-calendar-event-secret-min32',
    RATE_LIMIT_MAX_ATTEMPTS: '60',
    RATE_LIMIT_WINDOW_MS: '60000',
  },
});
const dbmod = await import('../server/db.js');
const db = dbmod.get();
const { DISPLAY_COOKIE } = await import('../server/services/display-accounts.js');

await fetch(`${BASE}/api/v1/auth/setup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'admin', display_name: 'Admin', password: 'adminpass123' }),
});

/** @param {string} username @param {string} password */
async function login(username, password) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `login ${username}`);
  const cookie = cookieHeader(res.headers.get('set-cookie'));
  const me = await (await fetch(`${BASE}/api/v1/auth/me`, { headers: { Cookie: cookie } })).json();
  return { cookie, csrfToken: me.csrfToken };
}

/** @param {{ cookie: string, csrfToken: string }} session */
function as(session) {
  const headers = { 'Content-Type': 'application/json', Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken };
  /** @param {string} method @param {string} path @param {object} [body] */
  return async (method, path, body) => {
    const res = await fetch(`${BASE}/api/v1${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}

/** Same as test-display-actions.js: a display's write path needs the session-carried CSRF token, not just its own cookie.
 * @param {string} token */
function asDisplay(token) {
  const jar = new Map([[DISPLAY_COOKIE, token]]);
  /** @type {string | null} */
  let csrf = null;
  /** @param {string} method @param {string} path @param {object} [body] */
  const send = async (method, path, body) => {
    /** @type {Record<string, string>} */
    const headers = {
      'Content-Type': 'application/json',
      Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    };
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const fresh = res.headers.get('x-csrf-token');
    if (fresh) csrf = fresh;
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  /** @param {string} method @param {string} path @param {object} [body] */
  return async (method, path, body) => {
    if (!csrf && !['GET', 'HEAD', 'OPTIONS'].includes(method)) await send('GET', '/preferences');
    return send(method, path, body);
  };
}

const admin = as(await login('admin', 'adminpass123'));

const createdDisplay = await admin('POST', '/displays', { display_name: 'Kueche' });
const displayId = createdDisplay.body.data.id;
const issued = await admin('POST', `/displays/${displayId}/pairing-code`, {});
const paired = await fetch(`${BASE}/api/v1/displays/pair`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ code: issued.body.data.code }),
});
const pairedCookieMatch = String(paired.headers.get('set-cookie') || '').match(new RegExp(`${DISPLAY_COOKIE}=([^;]+)`));
assert.ok(pairedCookieMatch, 'the pairing response carries the display cookie');
const displayToken = decodeURIComponent(pairedCookieMatch[1]);
const display = asDisplay(displayToken);

/** @param {string} username @param {string} name */
function addMember(username, name) {
  return Number(db.prepare(`
    INSERT INTO users(username, display_name, password_hash, role, family_role)
    VALUES (?, ?, '$argon2id$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA', 'member', 'child') RETURNING id
  `).get(username, name).id);
}

const LEA = addMember('lea', 'Lea');
const MAX = addMember('max', 'Max');
const GAST = addMember('gast', 'Gast');
db.prepare('INSERT INTO split_expense_guest_users(user_id) VALUES (?)').run(GAST);
const HELFERIN = addMember('clara', 'Clara');
db.prepare('INSERT INTO housekeeping_workers (user_id) VALUES (?)').run(HELFERIN);

const minimalBody = () => ({ title: 'Zahnarzt', start_datetime: '2099-06-01T10:00', assigned_to: [LEA] });

/** @param {boolean} on */
function switchOn(on) {
  return admin('PATCH', `/displays/${displayId}`, { can_create_calendar_event: on });
}

// --------------------------------------------------------
// The switch
// --------------------------------------------------------

test('off by default: the tablet cannot create an event', async () => {
  const res = await display('POST', '/calendar', minimalBody());
  assert.equal(res.status, 403);
  assert.equal(res.body.reason, 'display_action');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, 0);
});

test('GET /displays carries the switch, and PATCH sets it per display', async () => {
  const list = await admin('GET', '/displays');
  assert.equal(list.status, 200);
  const row = list.body.data.find((/** @type {any} */ d) => d.id === displayId);
  assert.equal(row.can_create_calendar_event, false, 'off by default');

  const on = await switchOn(true);
  assert.equal(on.status, 200);
  assert.equal(on.body.data.can_create_calendar_event, true);
  const after = await admin('GET', '/displays');
  assert.equal(after.body.data.find((/** @type {any} */ d) => d.id === displayId).can_create_calendar_event, true);
});

test('a tablet itself never reaches PATCH /displays/:id', async () => {
  await switchOn(true);
  assert.equal((await display('PATCH', `/displays/${displayId}`, { can_create_calendar_event: false })).status, 403);
  await switchOn(true); // leave it on for the following tests
});

// --------------------------------------------------------
// Switched on: the happy path
// --------------------------------------------------------

test('switched on, a minimal payload creates the event, household-visible, in the chosen person\'s name', async () => {
  await switchOn(true);
  const res = await display('POST', '/calendar', minimalBody());
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const id = res.body.data.id;
  const row = db.prepare('SELECT title, start_datetime, all_day, assigned_to, created_by, visibility FROM calendar_events WHERE id = ?').get(id);
  assert.equal(row.title, 'Zahnarzt');
  assert.equal(row.all_day, 0);
  assert.equal(row.assigned_to, LEA, 'assigned to the chosen person');
  assert.equal(row.created_by, LEA, 'created in the chosen person\'s name');
  assert.equal(row.visibility, 'all', 'always visible to the whole household');

  // A household member without any assignment still reads a household event.
  const other = await admin('GET', `/calendar/${id}`);
  assert.equal(other.status, 200, 'the household reads it too');
});

test('all day, no time, is accepted', async () => {
  await switchOn(true);
  const res = await display('POST', '/calendar', { title: 'Ferientag', start_datetime: '2099-07-01', all_day: true, assigned_to: [LEA] });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const row = db.prepare('SELECT all_day, start_datetime FROM calendar_events WHERE id = ?').get(res.body.data.id);
  assert.equal(row.all_day, 1);
  assert.equal(row.start_datetime, '2099-07-01');
});

// --------------------------------------------------------
// The chosen person
// --------------------------------------------------------

test('without a named person, nothing is created', async () => {
  await switchOn(true);
  const before = db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n;
  const res = await display('POST', '/calendar', { title: 'Ohne Person', start_datetime: '2099-06-02T10:00' });
  assert.equal(res.status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, before);
});

test('only household members can be named: a guest, a helper, another display, an unknown id', async () => {
  await switchOn(true);
  for (const who of [GAST, HELFERIN, displayId, 999999]) {
    const res = await display('POST', '/calendar', { title: 'Unerreichbar', start_datetime: '2099-06-03T10:00', assigned_to: [who] });
    assert.equal(res.status, 400, `refused: ${who}`);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM calendar_events WHERE title = 'Unerreichbar'").get().n, 0);
});

test('the chosen person must have write access to the calendar module herself', async () => {
  await switchOn(true);
  db.prepare(`
    INSERT INTO access_permissions (subject_type, subject_id, resource_type, resource_key, access)
    VALUES ('user', ?, 'module', 'calendar', 'read')
  `).run(String(MAX));

  const denied = await display('POST', '/calendar', { title: 'Ohne Recht', start_datetime: '2099-06-04T10:00', assigned_to: [MAX] });
  assert.equal(denied.status, 403);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM calendar_events WHERE title = 'Ohne Recht'").get().n, 0);

  db.prepare("DELETE FROM access_permissions WHERE subject_id = ? AND resource_key = 'calendar'").run(String(MAX));
  const allowed = await display('POST', '/calendar', { title: 'Mit Recht', start_datetime: '2099-06-04T11:00', assigned_to: [MAX] });
  assert.equal(allowed.status, 201, 'with write access it works');
});

// --------------------------------------------------------
// The strict field allowlist
// --------------------------------------------------------

test('every field outside title, start_datetime, all_day, assigned_to is refused, not dropped', async () => {
  await switchOn(true);
  const before = db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n;
  const extras = [
    { visibility: 'private' },
    { recurrence_rule: 'FREQ=DAILY' },
    { target_caldav_account_id: 1, target_caldav_calendar_url: 'https://example.invalid/cal' },
    { target_google_calendar_id: 'primary' },
    { local_calendar_id: 1 },
    { description: 'heimlich' },
    { location: 'irgendwo' },
    { color: '#ff0000' },
    { icon: 'heart' },
    { countdown: true },
    { is_marker: true },
  ];
  for (const extra of extras) {
    const res = await display('POST', '/calendar', { ...minimalBody(), ...extra });
    assert.equal(res.status, 400, JSON.stringify(extra));
    assert.equal(res.body.reason, 'display_field_not_allowed', JSON.stringify(extra));
    for (const key of Object.keys(extra)) {
      assert.ok(res.body.error.includes(key), `the refusal names the field: ${key}`);
    }
  }

  // An attachment goes through an older, module-wide gate first
  // (refuseUploadWithoutDocumentsWrite, server/routes/calendar/helpers.js): no
  // caller without documents:write gets past it, a display included - still a
  // clear 4xx, just a different one than the allowlist's own.
  const withAttachment = await display('POST', '/calendar', {
    ...minimalBody(), attachment_data: 'data:text/plain;base64,aGk=', attachment_name: 'note.txt',
  });
  assert.equal(withAttachment.status, 403);
  assert.equal(withAttachment.body.reason, 'ATTACHMENT_UPLOAD_REFUSED');

  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get().n, before,
    'none of the refused attempts above created anything');
});

// --------------------------------------------------------
// No other calendar route opens
// --------------------------------------------------------

test('no other calendar write route opens for a display', async () => {
  await switchOn(true);
  const created = await display('POST', '/calendar', minimalBody());
  assert.equal(created.status, 201);
  const id = created.body.data.id;
  /** @type {[string, string, object | undefined][]} */
  const shut = [
    ['PUT', `/calendar/${id}`, { title: 'Umbenannt', start_datetime: '2099-06-01T10:00' }],
    ['DELETE', `/calendar/${id}`, undefined],
    ['POST', `/calendar/${id}/comments`, { body: 'hallo' }],
    ['POST', `/calendar/${id}/exceptions`, {}],
    ['POST', '/calendar/calendars', { name: 'Neu' }],
    ['POST', '/calendar/caldav/accounts', { url: 'https://example.invalid', username: 'u', password: 'p' }],
  ];
  for (const [method, path, body] of shut) {
    const res = await display(method, path, body);
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.equal(db.prepare('SELECT title FROM calendar_events WHERE id = ?').get(id).title, 'Zahnarzt');
});

test('switching off again refuses the next attempt, already created events are untouched', async () => {
  await switchOn(true);
  const created = await display('POST', '/calendar', minimalBody());
  assert.equal(created.status, 201);
  const id = created.body.data.id;

  await switchOn(false);
  const res = await display('POST', '/calendar', minimalBody());
  assert.equal(res.status, 403);
  assert.equal(res.body.reason, 'display_action');
  assert.equal(db.prepare('SELECT title FROM calendar_events WHERE id = ?').get(id).title, 'Zahnarzt', 'the earlier event stands');
});
