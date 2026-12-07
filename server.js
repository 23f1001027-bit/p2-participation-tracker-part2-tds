'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const { OAuth2Client } = require('google-auth-library');
const { forecast } = require('./forecast');

// ---------- Config ----------
const PORT = process.env.PORT || 3000;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const ALLOWED_DOMAIN = (process.env.ALLOWED_DOMAIN || 'ds.study.iitm.ac.in').toLowerCase();
// Owner-only settings (Render → Environment). Students can't change any of these.
// A bad value is logged and ignored, so a typo can't break the site or show nonsense.
function dateSetting(name, fallback) {
  const v = process.env[name];
  if (v && !Number.isNaN(new Date(v).getTime()) && /[+-]\d\d:\d\d$|Z$/.test(v)) return v;
  if (v) console.error(`[config] ${name}="${v}" is not a full date with a time zone (e.g. ${fallback}). Using ${fallback}.`);
  return fallback;
}
function countSetting(name) {
  const v = (process.env[name] || '').trim().replace(/,/g, '');
  if (!v) return null;
  if (/^\d{1,6}$/.test(v) && Number(v) > 0) return Number(v);
  console.error(`[config] ${name}="${process.env[name]}" is not a whole number above 0. Ignoring it.`);
  return null;
}
const DEADLINE = dateSetting('DEADLINE', '2026-12-13T23:59:59+05:30');
// The question's checkpoint: the course team announces the official count at this moment.
const CHECKPOINT = dateSetting('CHECKPOINT', '2026-12-12T23:59:59+05:30');
// Owner-set numbers. Leave empty until they are announced.
const CHECKPOINT_COUNT = countSetting('CHECKPOINT_COUNT');
const OFFICIAL_ANSWER = countSetting('OFFICIAL_ANSWER');

// ---------- Part 1 pace (read-only reference data) ----------
// When each of Part 1's 606 players first answered, from the course's published data, as the
// share who had answered N hours before the deadline. It ships with the code, is checked once at
// startup and is served from memory: nothing a student sends can change it. If the file is
// missing or fails a check, /api/pace answers 404 and the page simply hides that section.
const PACE = (function loadPace() {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'part1-pace.json'), 'utf8'));
    const a = d.share;
    const ok = Array.isArray(a) && a.length > 10 && a.length < 5000
      && typeof d.stepHours === 'number' && d.stepHours > 0
      && typeof d.durationHours === 'number' && d.durationHours > 0
      && a[0] === 1 && a[a.length - 1] === 0
      && a.every((v, i) => typeof v === 'number' && v >= 0 && v <= 1 && (i === 0 || v <= a[i - 1]));
    if (!ok) throw new Error('failed validation');
    return Object.freeze({ players: d.players, durationHours: d.durationHours, stepHours: d.stepHours, share: Object.freeze(a.slice()), source: d.source });
  } catch (e) {
    console.error('[pace] Part 1 pace data unavailable:', e.message);
    return null;
  }
})();
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const HASH_SALT = process.env.HASH_SALT || '';
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_NAME = 'p2b_session';

if (!GOOGLE_CLIENT_ID) console.warn('[warn] GOOGLE_CLIENT_ID is not set: sign-in will not work.');
if (!SESSION_SECRET || !HASH_SALT) {
  if (IS_PROD) {
    console.error('[fatal] SESSION_SECRET and HASH_SALT must be set in production.');
    process.exit(1);
  }
  console.warn('[warn] SESSION_SECRET / HASH_SALT not set: using insecure dev defaults.');
}
const sessionKey = SESSION_SECRET || 'dev-session-secret';
const hashSalt = HASH_SALT || 'dev-hash-salt';

const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

// We never store emails. Each student is stored as a keyed hash of their email,
// which is enough to de-duplicate but cannot be reversed without HASH_SALT.
function studentId(email) {
  return crypto.createHmac('sha256', hashSalt).update(email.trim().toLowerCase()).digest('hex');
}

// ---------- Storage (Postgres on Render, JSON file locally) ----------
function createStore() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 30000,
    });
    // If the database drops an idle connection (maintenance, restarts), log it and carry on.
    // Without this listener Node treats it as an uncaught error and the server exits.
    pool.on('error', (err) => console.error('[db] idle connection error (recovering):', err.message));
    return {
      kind: 'postgres',
      async init() {
        // Tables are prefixed p2b_ so they can never clash with Part 1's, even in a shared database.
        // Each student is a keyed hash of their email plus when they were counted. No names, no emails.
        await pool.query(`CREATE TABLE IF NOT EXISTS p2b_participants (
          id TEXT PRIMARY KEY,
          answered_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
        // A single site-wide "last changed" time (not linked to any student).
        await pool.query('CREATE TABLE IF NOT EXISTS p2b_meta (k TEXT PRIMARY KEY, v TIMESTAMPTZ)');
        // Count over time for the chart: just (time, total). Never linked to any student.
        await pool.query('CREATE TABLE IF NOT EXISTS p2b_count_history (t TIMESTAMPTZ NOT NULL DEFAULT now(), n INT NOT NULL)');
        // The unique-visitor count was removed: delete anything it stored.
        await pool.query('DROP TABLE IF EXISTS p2b_views');
      },
      async has(id) {
        const r = await pool.query('SELECT 1 FROM p2b_participants WHERE id = $1', [id]);
        return r.rowCount > 0;
      },
      async add(id) {
        const r = await pool.query('INSERT INTO p2b_participants (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
        if (r.rowCount) await this._touch();
      },
      async remove(id) {
        const r = await pool.query('DELETE FROM p2b_participants WHERE id = $1', [id]);
        if (r.rowCount) await this._touch();
      },
      async stats() {
        const r = await pool.query(`SELECT (SELECT COUNT(*)::int FROM p2b_participants) AS n,
                                           (SELECT v FROM p2b_meta WHERE k = 'last_change') AS last,
                                           (SELECT MAX(answered_at) FROM p2b_participants) AS last_sign_in`);
        return { count: r.rows[0].n, lastUpdate: r.rows[0].last, lastSignIn: r.rows[0].last_sign_in};
      },
      async _touch() {
        await pool.query(`INSERT INTO p2b_meta (k, v) VALUES ('last_change', now())
                          ON CONFLICT (k) DO UPDATE SET v = now()`);
        await pool.query('INSERT INTO p2b_count_history (n) SELECT COUNT(*)::int FROM p2b_participants');
      },
      async history() {
        const r = await pool.query('SELECT t, n FROM p2b_count_history ORDER BY t');
        return r.rows.map((x) => ({ t: new Date(x.t).getTime(), n: x.n }));
      },
    };
  }

  const file = process.env.DATA_FILE || path.join(__dirname, 'data.json');
  let data = { ids: {}, lastChange: null, history: [] }; // ids: { hash: answeredAtISO }; history: [[ms, n]]
  return {
    kind: 'file',
    async init() {
      try {
        const d = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (d && d.ids && !Array.isArray(d.ids)) data = d;
        else if (d && Array.isArray(d.ids)) data = { ids: Object.fromEntries(d.ids.map((k) => [k, d.lastChange || new Date().toISOString()])), lastChange: d.lastChange };
        else data = { ids: { ...d }, lastChange: Object.values(d).sort().pop() || null };
      } catch { data = { ids: {}, lastChange: null }; }
      if (!Array.isArray(data.history)) {
        data.history = Object.values(data.ids).sort().map((t, i) => [new Date(t).getTime(), i + 1]);
      }
      delete data.views; // the removed unique-visitor count
    },
    async has(id) { return Object.prototype.hasOwnProperty.call(data.ids, id); },
    async add(id) { if (!(await this.has(id))) { data.lastChange = data.ids[id] = new Date().toISOString(); this._log(); this._save(); } },
    async remove(id) { if (await this.has(id)) { delete data.ids[id]; data.lastChange = new Date().toISOString(); this._log(); this._save(); } },
    async history() { return data.history.map(([t, n]) => ({ t, n })); },
    _log() { data.history.push([Date.now(), Object.keys(data.ids).length]); },
    async stats() { return { count: Object.keys(data.ids).length, lastUpdate: data.lastChange, lastSignIn: Object.values(data.ids).sort().pop() || null}; },
    _save() { fs.writeFileSync(file, JSON.stringify(data)); },
  };
}
const store = createStore();

// Cache the count for a few seconds so many open tabs don't each hit the database.
// Any add/remove clears it, so the person who just changed their status sees it at once.
const COUNT_CACHE_MS = 5000;
let countCache = null; // { at, value }
async function cachedStats() {
  if (countCache && Date.now() - countCache.at < COUNT_CACHE_MS) return countCache.value;
  const value = await store.stats();
  countCache = { at: Date.now(), value };
  return value;
}
function clearCountCache() { countCache = null; historyCache = null; }

// ---------- Count-over-time chart ----------
// Only the site owner controls the chart, through environment variables on Render:
//   CHART_ENABLED=false         hide the chart
//   CHART_BUCKET_MINUTES=60     one bar per N minutes (min 5); 60 = one bar per hour, 360 = 6-hour blocks
//   CHART_START=<ISO time>      first time shown (default: first recorded change)
//   CHART_END=<ISO time>        last time shown (default: now, capped at DEADLINE)
const CHART = {
  enabled: process.env.CHART_ENABLED !== 'false',
  bucketMin: Math.max(5, parseInt(process.env.CHART_BUCKET_MINUTES || '60', 10) || 60),
  start: process.env.CHART_START ? new Date(process.env.CHART_START).getTime() : null,
  end: process.env.CHART_END ? new Date(process.env.CHART_END).getTime() : null,
};
const HISTORY_CACHE_MS = 15000;
let historyCache = null;
async function chartSeries() {
  if (historyCache && Date.now() - historyCache.at < HISTORY_CACHE_MS) return historyCache.value;
  // Sign-ins per block. count_history holds the total after every change, so each
  // step up is one sign-in (undos are steps down and are not counted as activity).
  const rows = await store.history();
  const deadline = CLOSE_AT;
  const now = Date.now();
  const end = Math.min(CHART.end || now, now, deadline);
  // Align blocks to India time (00:00, 06:00, 12:00, 18:00 IST for 6-hour blocks).
  const IST_OFFSET = 330 * 60000;
  let step = CHART.bucketMin * 60000;
  let start = CHART.start || (rows.length ? rows[0].t : end);
  const MAX_BLOCKS = 400;
  if ((end - start) / step > MAX_BLOCKS) step = Math.ceil((end - start) / MAX_BLOCKS / step) * step;
  start = Math.floor((start + IST_OFFSET) / step) * step - IST_OFFSET;
  const blocks = [];
  if (rows.length && start < end) {
    for (let t = start; t < end; t += step) blocks.push({ t, n: 0, ongoing: end === now && t + step > now });
    let prev = 0;
    for (const r of rows) {
      const up = r.n - prev;
      prev = r.n;
      if (up <= 0 || r.t < start || r.t > end) continue;
      const i = Math.min(blocks.length - 1, Math.floor((r.t - start) / step));
      blocks[i].n += up;
    }
  }
  const value = { enabled: true, bucketMinutes: step / 60000, blocks };
  historyCache = { at: Date.now(), value };
  return value;
}

// ---------- Checkpoint ----------
// After the checkpoint passes: what this tracker had counted at that exact moment, and the
// official number the course team announced (once the owner sets CHECKPOINT_COUNT).
let checkpointCache = null;
async function checkpointInfo() {
  const at = new Date(CHECKPOINT).getTime() + 1000; // includes the checkpoint's last second
  if (Date.now() < at) return { at: CHECKPOINT, passed: false };
  if (!checkpointCache) {
    const rows = await store.history();
    let tracked = 0;
    for (const r of rows) { if (r.t <= at) tracked = r.n; else break; }
    checkpointCache = { at: CHECKPOINT, passed: true, tracked };
  }
  return { ...checkpointCache, official: CHECKPOINT_COUNT };
}

// ---------- Forecast ----------
// Shown only after the checkpoint, once the owner has set CHECKPOINT_COUNT (the official number).
// Computed here on the server from the official number, this tracker's own counts and the Part 1
// pace, so every visitor sees the same thing. FORECAST_ENABLED=false hides it. See forecast.js.
const FORECAST_ENABLED = process.env.FORECAST_ENABLED !== 'false';
function forecastInfo(count, cp) {
  if (!FORECAST_ENABLED || !PACE || !cp || !cp.passed || !CHECKPOINT_COUNT) return null;
  const now = Math.min(Date.now(), CLOSE_AT);
  const f = forecast({
    pace: PACE,
    official: CHECKPOINT_COUNT,
    trackerAtCp: cp.tracked,
    trackerNow: count,
    hoursLeft: (CLOSE_AT - now) / 3600000,
    hoursLeftAtCp: (CLOSE_AT - (new Date(CHECKPOINT).getTime() + 1000)) / 3600000,
  });
  return f && { ...f, official: CHECKPOINT_COUNT, trackerAtCp: cp.tracked, trackerNow: count, final: Date.now() >= CLOSE_AT };
}

// ---------- Sessions (stateless, HMAC-signed cookie) ----------
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', sessionKey).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', sessionKey).update(body).digest('base64url');
  const a = Buffer.from(mac || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}
function requireAuth(req, res, next) {
  const s = verify(req.cookies[COOKIE_NAME]);
  if (!s) return res.status(401).json({ error: 'Sign in with your student Google account.' });
  req.session = s;
  next();
}
// DEADLINE is the last second that still counts (11:59:59 p.m.), so tracking closes one
// second later, at midnight: every moment of that final second is still accepted.
const CLOSE_AT = new Date(DEADLINE).getTime() + 1000;
function deadlinePassed() {
  return Date.now() >= CLOSE_AT;
}

// ---------- App ----------
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use(cookieParser());

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Google Identity Services needs its own script, frame and style origins.
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://accounts.google.com/gsi/client",
      "frame-src https://accounts.google.com/gsi/",
      "connect-src 'self' https://accounts.google.com/gsi/",
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: https://*.googleusercontent.com",
    ].join('; ')
  );
  next();
});

// POSTs must be JSON: a cross-site form cannot send that without a CORS preflight.
app.use((req, res, next) => {
  if (req.method === 'POST' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected application/json' });
  }
  next();
});

// Until the database is ready, routes that need it answer 503 instead of crashing.
// The page itself, /api/config and /healthz keep working throughout.
let storeReady = false;
app.use((req, res, next) => {
  if (storeReady) return next();
  const needsDb = (req.path.startsWith('/api/') && req.path !== '/api/config') || req.path.startsWith('/auth/');
  if (!needsDb) return next();
  res.set('Retry-After', '5');
  res.status(503).json({ error: 'The tracker is starting up. Try again in a few seconds.' });
});

app.get('/api/config', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ clientId: GOOGLE_CLIENT_ID, domain: ALLOWED_DOMAIN, deadline: DEADLINE, checkpoint: CHECKPOINT, now: Date.now() });
});

app.post('/auth/google', async (req, res, next) => { try {
  if (deadlinePassed()) {
    return res.status(403).json({ error: 'Tracking has stopped.', stopped: true });
  }
  const credential = req.body && req.body.credential;
  if (!credential) return res.status(400).json({ error: 'Missing credential' });
  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    return res.status(401).json({ error: 'Google sign-in could not be verified.' });
  }
  const email = String(payload.email || '').toLowerCase();
  const hd = String(payload.hd || '').toLowerCase();
  if (!payload.email_verified || hd !== ALLOWED_DOMAIN || !email.endsWith('@' + ALLOWED_DOMAIN)) {
    return res.status(403).json({ error: `Only @${ALLOWED_DOMAIN} accounts can use this tracker.` });
  }
  const session = {
    sid: studentId(email),
    exp: Date.now() + SESSION_TTL_MS,
  };
  // The page tells students to sign in only after answering in the bot,
  // so signing in counts them (they can undo it on the page).
  await store.add(session.sid);
  clearCountCache();
  res.cookie(COOKIE_NAME, sign(session), {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({ ok: true });
} catch (e) { next(e); } });

app.post('/auth/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/me', async (req, res, next) => {
  try {
    const s = verify(req.cookies[COOKIE_NAME]);
    if (!s) return res.json({ loggedIn: false });
    res.json({ loggedIn: true, answered: await store.has(s.sid) });
  } catch (e) { next(e); }
});

// The count is only for students who are in it: signed in and counted. (In Part 1 many people
// used the count without ever signing in.) Once tracking closes, everyone can see the final count.
async function canSeeCount(req) {
  if (deadlinePassed()) return true;
  const s = verify(req.cookies[COOKIE_NAME]);
  return Boolean(s && (await store.has(s.sid)));
}
const LOCKED = { error: 'Sign in after you answer to see the count.', locked: true };

app.get('/api/count', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (!(await canSeeCount(req))) return res.status(403).json({ ...LOCKED, now: Date.now() });
    const { count, lastUpdate, lastSignIn } = await cachedStats();
    const cp = await checkpointInfo();
    res.set('Cache-Control', 'no-store');
    res.json({ count, lastUpdate, lastSignIn, now: Date.now(), deadlinePassed: deadlinePassed(),
      checkpoint: cp, forecast: forecastInfo(count, cp), officialAnswer: OFFICIAL_ANSWER });
  } catch (e) { next(e); }
});

app.post('/api/answered', requireAuth, async (req, res, next) => {
  try {
    if (deadlinePassed()) return res.status(403).json({ error: 'Tracking has stopped.' });
    const answered = Boolean(req.body && req.body.answered);
    if (answered) await store.add(req.session.sid);
    else await store.remove(req.session.sid);
    clearCountCache();
    const { count } = await store.stats();
    res.json(answered ? { answered, count } : { answered }); // undoing hides the count again
  } catch (e) { next(e); }
});

app.get('/api/pace', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (!(await canSeeCount(req))) return res.status(403).json(LOCKED);
    if (!PACE) return res.status(404).json({ error: 'Not available' });
    res.json(PACE);
  } catch (e) { next(e); }
});

app.get('/api/history', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (!(await canSeeCount(req))) return res.status(403).json(LOCKED);
    if (!CHART.enabled) return res.json({ enabled: false, blocks: [] });
    res.json(await chartSeries());
  } catch (e) { next(e); }
});

// The unique-visitor count was removed. Clear its old cookie from browsers that still have it.
app.use((req, res, next) => {
  if (req.cookies && req.cookies.p2b_visitor) res.clearCookie('p2b_visitor', { path: '/' });
  next();
});

app.get('/healthz', (req, res) => res.send('ok'));

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Try again.' });
});

process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));

// Open the port straight away, then keep trying the database until it answers.
// A database that is briefly unreachable (e.g. Render maintenance) no longer crashes the server.
app.listen(PORT, () => console.log(`Tracker on :${PORT} (storage: ${store.kind})`));

// ---------- Keep the free Render instance awake ----------
// Render puts free services to sleep after 15 idle minutes. Visiting our own public URL every
// 10 minutes counts as traffic, so it stays awake. Render sets RENDER_EXTERNAL_URL itself;
// set KEEP_AWAKE=false to turn this off. It stops on its own 2 hours after DEADLINE.
const SELF_URL = process.env.RENDER_EXTERNAL_URL;
if (SELF_URL && process.env.KEEP_AWAKE !== 'false') {
  const stopAt = new Date(DEADLINE).getTime() + 2 * 3600 * 1000;
  const timer = setInterval(async () => {
    if (Date.now() > stopAt) { clearInterval(timer); console.log('[keep-awake] stopped after deadline'); return; }
    try { await fetch(SELF_URL.replace(/\/$/, '') + '/healthz', { signal: AbortSignal.timeout(20000) }); }
    catch (e) { console.error('[keep-awake] ping failed:', e.message); }
  }, 10 * 60 * 1000);
  timer.unref();
  console.log('[keep-awake] pinging', SELF_URL, 'every 10 minutes');
}
(async function initStorage(attempt = 1) {
  try {
    await store.init();
    storeReady = true;
    console.log(`[db] storage ready${attempt > 1 ? ` after ${attempt} attempts` : ''}`);
  } catch (e) {
    const wait = Math.min(30000, 2000 * attempt);
    console.error(`[db] storage not ready (attempt ${attempt}): ${e.message}. Retrying in ${wait / 1000}s`);
    setTimeout(() => initStorage(attempt + 1), wait);
  }
})();
