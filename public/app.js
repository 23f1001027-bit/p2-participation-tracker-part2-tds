'use strict';
// Part 1 pace data and the latest checkpoint info (used by renderPace, further down)
let pace = null;
let lastCheckpoint = null;
// Time comes from the server, not this device: a wrong (or deliberately changed) clock on a phone
// or laptop can't move the countdown, the closing moment or the Part 1 pace numbers.
let clockSkew = 0;
function nowMs() { return Date.now() + clockSkew; }
function syncClock(serverNow, sentAt) {
  const back = Date.now();
  if (typeof serverNow !== 'number' || !Number.isFinite(serverNow) || back - sentAt > 5000) return;
  clockSkew = serverNow - (sentAt + back) / 2;
}

const $ = (id) => document.getElementById(id);

// Make copying harder: no copy/cut, no dragging text or images, no right-click menu (links keep theirs,
// so they can still be opened in a new tab). Screenshots can't be blocked by any website.
(function noCopy() {
  const stop = (e) => e.preventDefault();
  ['copy', 'cut', 'dragstart', 'selectstart'].forEach((t) => document.addEventListener(t, stop));
  document.addEventListener('contextmenu', (e) => { if (!(e.target.closest && e.target.closest('a[href]'))) e.preventDefault(); });
  document.addEventListener('keydown', (e) => {
    const k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'c' || k === 'x' || k === 'a' || k === 'p' || k === 's')) e.preventDefault();
  });
})();
let config = null;
let me = null;
let shownCount = null;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'Request failed'), { status: res.status });
  return body;
}

function showError(el, msg) {
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- Theme ----------
function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
$('theme-toggle').addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('theme', next); } catch (e) {}
  if (me && !me.loggedIn) renderGoogleButton();
});

// ---------- Sign-in ----------
let gsiReady = false;
function renderGoogleButton() {
  if (trackingStopped()) return; // sign-in is locked once tracking stops
  if (!window.google || !google.accounts || !google.accounts.id) {
    return setTimeout(renderGoogleButton, 150);
  }
  if (!config.clientId) {
    return showError($('login-error'), 'Sign-in is not configured yet (GOOGLE_CLIENT_ID missing).');
  }
  if (!gsiReady) {
    google.accounts.id.initialize({
      client_id: config.clientId,
      callback: onCredential,
      hd: config.domain,
      ux_mode: 'popup',
      auto_select: false,
    });
    gsiReady = true;
  }
  $('gsi-button').innerHTML = '';
  google.accounts.id.renderButton($('gsi-button'), {
    theme: isDark() ? 'filled_black' : 'outline',
    size: 'large',
    shape: 'pill',
    text: 'signin_with',
  });
}

async function onCredential(response) {
  showError($('login-error'), '');
  try {
    await api('/auth/google', { method: 'POST', body: JSON.stringify({ credential: response.credential }) });
    await loadMe();
    refreshCount();
    setTimeout(loadChart, 800);
    showDoggo();
  } catch (e) {
    if (e.status === 403 && /stopped/i.test(e.message)) return loadMe(true);
    showError($('login-error'), e.message);
  }
}

// The deadline is the last second that counts (11:59:59 p.m.), so tracking closes a second later.
function closeAt() { return new Date(config.deadline).getTime() + 1000; }
function trackingStopped() {
  return config && nowMs() >= closeAt();
}

$('logout').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  try { localStorage.removeItem('p2t_first_name'); } catch {}
  if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
  await loadMe();
  refreshCount();
});

// ---------- Counter (public) ----------
function animateCount(to) {
  const el = $('count');
  $('count-noun').textContent = to === 1 ? 'student has' : 'students have';
  const from = shownCount == null ? 0 : shownCount;
  shownCount = to;
  if (from === to) { el.textContent = to.toLocaleString('en-IN'); return; }
  const start = performance.now();
  const dur = 700;
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(from + (to - from) * eased).toLocaleString('en-IN');
    if (t < 1) requestAnimationFrame(step);
    else { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  };
  requestAnimationFrame(step);
}

// Date and time (IST) of the most recent sign-in still counted
const fmtStampDate = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const fmtStampTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
// While live: "Last change X ago" (any sign-in or undo). After the deadline: the final sign-in's date and time.
function stampText(lastUpdate, lastSignIn, stopped) {
  if (stopped) {
    if (!lastSignIn) return '';
    const d = new Date(lastSignIn);
    return `The final sign in was on ${fmtStampDate.format(d)}, ${fmtStampTime.format(d)} IST`;
  }
  if (!lastUpdate) return 'No one yet. Be the first.';
  const sec = Math.max(0, Math.round((nowMs() - new Date(lastUpdate).getTime()) / 1000));
  if (sec < 60) return 'Last change just now';
  if (sec < 3600) return `Last change ${Math.round(sec / 60)} min ago`;
  if (sec < 86400) return `Last change ${Math.round(sec / 3600)} h ago`;
  return `Last change ${Math.round(sec / 86400)} d ago`;
}

// ---------- The Saturday checkpoint ----------
// Before it: an explainer. After it: the tracker's count at that moment, and once the owner
// sets CHECKPOINT_COUNT on Render, the official number and the share of players counted here.
const fmtCp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
let cpRendered = '';
function renderCheckpoint(cp, count, stopped) {
  if (!cp || !cp.passed) return;
  const key = JSON.stringify([cp, count, stopped]);
  if (key === cpRendered) return;
  cpRendered = key;
  const n = (x) => Number(x).toLocaleString('en-IN');
  let html = `<div class="cp-grid">
      <div class="cp-cell"><b>${n(cp.tracked)}</b><span>counted by this tracker at the checkpoint</span></div>
      <div class="cp-cell"><b>${cp.official ? n(cp.official) : '…'}</b><span>${cp.official ? 'had answered, says the course (official)' : 'official number: waiting for the announcement'}</span></div>
    </div>`;
  if (cp.official) {
    const pct = Math.round((cp.tracked / cp.official) * 100);
    html += `<p class="cp-share">So this tracker counted about <b>${pct}%</b> of players at the checkpoint.</p>`;
    html += stopped
      ? `<p>The tracker&rsquo;s final count was <strong>${n(count)}</strong>.</p>`
      : `<p>The tracker shows <strong>${n(count)}</strong> now. Use the share above as one ingredient, and remember the count keeps rising until midnight. The final guess is your call.</p>`;
  } else {
    html += '<p>The course will announce the official number soon. This card will update by itself.</p>';
  }
  $('cp-body').innerHTML = html;
}

function renderOfficial(answer) {
  if (!answer) return;
  $('official-num').textContent = Number(answer).toLocaleString('en-IN');
  $('official-box').hidden = false;
}

// ---------- Locked until you're signed in and counted ----------
// The server decides (it sends no numbers to anyone else); this only switches the page over.
let locked = null;
const cpBodyStart = $('cp-body').innerHTML;
function setLocked(on) {
  const cpPassed = config && config.checkpoint && nowMs() >= new Date(config.checkpoint).getTime() + 1000;
  document.body.classList.toggle('cp-passed', Boolean(cpPassed));
  if (on) {
    const signedInNotCounted = me && me.loggedIn && !me.answered;
    $('lock-title').textContent = signedInNotCounted ? 'You\'re not counted, so the count is hidden' : 'Sign in to see the count';
    $('lock-sub').innerHTML = signedInNotCounted
      ? 'Press <strong>I&rsquo;ve answered in the bot</strong> below once you&rsquo;ve sent your answer, and the count appears.'
      : 'The count is only for students who are in it. Sign in with your DS account once you&rsquo;ve answered, and you&rsquo;ll see it for as long as you stay signed in.';
  }
  if (on === locked) return;
  locked = on;
  document.body.classList.toggle('is-locked', on);
  $('lock-hero').hidden = !on;
  $('lock-why').hidden = !on;
  $('live-badge').hidden = on || trackingStopped();
  if (on) {
    // Drop every number that was on screen (e.g. after signing out or undoing).
    shownCount = null;
    $('count').textContent = '–';
    $('updated').innerHTML = '&nbsp;';
    cpRendered = '';
    $('cp-body').innerHTML = cpBodyStart;
    lastCheckpoint = null;
    pace = null;
    $('pace-chart').innerHTML = '';
    $('forecast-box').hidden = true;
    chartData = null;
    $('chart').innerHTML = '';
    $('chart-yaxis').innerHTML = '';
    $('chart-summary').textContent = '';
  } else {
    loadChart();
    loadPace();
  }
}

async function refreshCount() {
  try {
    const sentAt = Date.now();
    let r;
    try { r = await api('/api/count'); } catch (e) {
      if (e.status === 403) setLocked(true);
      return;
    }
    const { count, lastUpdate, lastSignIn, now, deadlinePassed, checkpoint, forecast, officialAnswer } = r;
    syncClock(now, sentAt);
    setLocked(false);
    animateCount(count);
    const stopped = deadlinePassed || trackingStopped();
    $('updated').textContent = stampText(lastUpdate, lastSignIn, stopped);
    renderCheckpoint(checkpoint, count, stopped);
    lastCheckpoint = checkpoint;
    renderPace();
    renderOfficial(officialAnswer);
    renderForecast(forecast, officialAnswer);
  } catch (e) { /* keep last value */ }
}

// ---------- Your status ----------
function renderStatus() {
  const btn = $('toggle');
  btn.disabled = false;
  if (me.answered) {
    $('status-text').innerHTML = '<span class="ok">✓</span> You\'re counted';
    btn.textContent = 'Undo: I haven\'t answered';
    btn.className = 'ghost';
  } else {
    $('status-text').textContent = 'You\'re not counted';
    btn.textContent = 'I\'ve answered in the bot';
    btn.className = 'primary';
  }
  if (trackingStopped()) {
    btn.disabled = true;
    btn.textContent = 'Tracking has stopped';
  }
}

$('toggle').addEventListener('click', async () => {
  const btn = $('toggle');
  btn.disabled = true;
  showError($('app-error'), '');
  try {
    const r = await api('/api/answered', { method: 'POST', body: JSON.stringify({ answered: !me.answered }) });
    me.answered = r.answered;
    if (typeof r.count === 'number') animateCount(r.count);
    refreshCount();
    setTimeout(loadChart, 800);
  } catch (e) {
    showError($('app-error'), e.message);
    if (e.status === 401) return loadMe();
  }
  renderStatus();
});

// ---------- Countdown ----------
function tick() {
  const left = Math.max(0, closeAt() - nowMs());
  const s = Math.floor(left / 1000);
  $('d').textContent = Math.floor(s / 86400);
  $('h').textContent = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
  $('m').textContent = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  $('s').textContent = String(s % 60).padStart(2, '0');
}

// ---------- Boot ----------
async function loadMe(forceStopped) {
  const stopped = forceStopped === true || trackingStopped();
  if (stopped) {
    // Tracking is over: show the notice and remove every way to sign in or change the count.
    $('view-stopped').hidden = false;
    $('count-title').textContent = 'Final count';
    $('live-badge').hidden = true;
    for (const id of ['view-login', 'login-notes', 'view-app', 'user', 'share']) $(id).hidden = true;
    $('gsi-button').innerHTML = '';
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.cancel();
    $('banner').textContent = 'Tracking stopped at 11:59:59 p.m. IST · This is not the official count';
    document.body.classList.add('is-stopped');
    return;
  }
  me = await api('/api/me');
  $('view-stopped').hidden = true;
  $('view-login').hidden = me.loggedIn;
  $('login-notes').hidden = me.loggedIn;
  $('view-app').hidden = !me.loggedIn;
  $('user').hidden = !me.loggedIn;
  if (me.loggedIn) {
    renderStatus();
    tick();
  } else {
    renderGoogleButton();
  }
}

async function boot() {
  const sentAt = Date.now();
  config = await api('/api/config');
  syncClock(config.now, sentAt);
  $('domain-label').textContent = '@' + config.domain;
  await loadMe();
  await refreshCount();
}

let stoppedShown = false;
setInterval(() => {
  if (!config) return;
  tick();
  // Switch the page over the moment tracking stops, without a reload.
  if (!stoppedShown && trackingStopped()) {
    stoppedShown = true;
    loadMe(true).catch(() => {});
    refreshCount();
  }
}, 1000);
setInterval(refreshCount, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCount(); });
boot().catch(() => {
  $('view-login').hidden = false;
  $('login-notes').hidden = false;
  showError($('login-error'), 'Could not reach the server. Refresh in a moment (the free server takes ~30s to wake up).');
});

// ---------- Spread the word ----------
(function setupShare() {
  const url = location.origin + '/';
  const text = 'Participation Guess 2 is live! How many of us will answer this time? '
    + 'Answer in the bot, then sign in to get counted and see the live count (IITM BS students only):';
  $('share-wa').href = 'https://wa.me/?text=' + encodeURIComponent(text + ' ' + url);
  $('share-tg').href = 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text);

  const status = (msg) => {
    $('share-status').textContent = msg;
    clearTimeout(status.t);
    status.t = setTimeout(() => { $('share-status').textContent = ''; }, 3000);
  };
  async function copy() {
    try { await navigator.clipboard.writeText(url); status('Link copied! Paste it in your groups.'); }
    catch (e) { status('Copy this link: ' + url); }
  }
  $('share-copy').addEventListener('click', copy);
  $('share-native').addEventListener('click', async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'Participation Guess Part 2 Tracker', text, url }); } catch (e) { /* closed */ }
    } else {
      copy();
    }
  });
})();

// ---------- Sign-ins per block (read-only chart) ----------
const IST = 'Asia/Kolkata';
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' });
const fmtDate = new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' });
const fmtHour = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', hour12: true });
const fmtFull = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const IST_OFFSET = 330 * 60000;
const DAY = 86400000;
let chartData = null;
let chartAnimate = true; // bars grow in on the first draw

function niceMax(v) {
  if (v <= 4) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}
function people(n) { return n.toLocaleString('en-IN') + (n === 1 ? ' person' : ' people'); }
function svgEl(tag, attrs, parent) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(el);
  return el;
}

// "6 p.m." style hour labels in IST
function hourLabel(t) {
  const d = new Date(t + IST_OFFSET);
  let h = d.getUTCHours(); const mi = d.getUTCMinutes();
  const ap = h < 12 ? 'a.m.' : 'p.m.';
  h = h % 12 || 12;
  return mi ? `${h}:${String(mi).padStart(2, '0')} ${ap}` : `${h} ${ap}`;
}
function blockRange(t) {
  const step = chartData.bucketMinutes * 60000;
  return `${fmtDay.format(t).replace(/,/g, '')}, ${hourLabel(t)} – ${hourLabel(t + step)}`;
}
function signIns(n) { return n.toLocaleString('en-IN') + (n === 1 ? ' sign-in' : ' sign-ins'); }

// Time-of-day groups (IST) for the "when do people have time" breakdown
const TOD = [
  { name: 'Late night', range: '12 a.m. – 6 a.m.' },
  { name: 'Morning', range: '6 a.m. – 12 p.m.' },
  { name: 'Afternoon', range: '12 p.m. – 6 p.m.' },
  { name: 'Evening', range: '6 p.m. – 12 a.m.' },
];
function todIndex(t) { return Math.floor(new Date(t + IST_OFFSET).getUTCHours() / 6); }

// Heat step 1-5 for a count, relative to the busiest block
function heatLevel(n, peak) { return n <= 0 || peak <= 0 ? 0 : Math.max(1, Math.min(5, Math.ceil((n / peak) * 5))); }

function roundedTop(x0, y0, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x0},${y0 + h} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + w - r} Q${x0 + w},${y0} ${x0 + w},${y0 + r} V${y0 + h} Z`;
}

function drawChart() {
  const host = $('chart');
  const bl = chartData && chartData.blocks;
  if (!bl || !bl.length) return;
  const K = 'n';
  host.innerHTML = '';
  host.classList.toggle('chart-grow', chartAnimate);
  chartAnimate = false;
  const hourly = chartData.bucketMinutes <= 60;
  const m = { top: 24, right: 8, bottom: hourly ? 46 : 30, left: 36 };
  // Every bar carries its number, so keep bars at least MIN_BAND wide; on a narrow
  // screen the chart scrolls sideways instead of squashing the labels.
  const MIN_BAND = hourly ? 20 : 24;
  const viewW = Math.max(280, host.clientWidth);
  const W = Math.max(viewW, Math.ceil(m.left + m.right + bl.length * MIN_BAND));
  const scrolls = W > viewW + 1;
  const H = viewW < 520 ? 230 : 290;
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const step = chartData.bucketMinutes * 60000;
  const peak = Math.max(...bl.map((b) => b[K]));
  const yMax = niceMax(Math.max(peak, 1));
  const ySteps = [4, 5, 3, 2].find((k) => yMax % k === 0) || 4;
  const band = iw / bl.length;
  const gap = Math.min(4, Math.max(1, band * 0.2));
  const bw = Math.max(1, band - gap);
  const bx = (i) => m.left + i * band + gap / 2;
  const y = (n) => m.top + ih - (n / yMax) * ih;
  const busiest = peak > 0 ? bl.findIndex((b) => b[K] === peak) : -1;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', style: scrolls ? `width:${W}px;max-width:none` : '',
    'aria-label': `Bar chart of sign-ins per ${hourly ? 'hour' : chartData.bucketMinutes / 60 + '-hour block'}, from ${fmtFull.format(bl[0].t)}.` +
      (busiest >= 0 ? ` The busiest block was ${blockRange(bl[busiest].t)} with ${signIns(peak)}.` : '') }, host);
  const defs = svgEl('defs', {}, svg);
  const pat = svgEl('pattern', { id: 'c-hatch', width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, defs);
  svgEl('line', { x1: 0, y1: 0, x2: 0, y2: 6, class: 'c-hatch-line' }, pat);

  // Gridlines + y labels (whole numbers only)
  for (let i = 0; i <= ySteps; i++) {
    const v = (yMax / ySteps) * i;
    const yy = Math.round(y(v)) + 0.5;
    svgEl('line', { x1: m.left, x2: W - m.right, y1: yy, y2: yy, class: i === 0 ? 'c-base' : 'c-grid' }, svg);
    const lab = svgEl('text', { x: m.left - 8, y: yy + 4, class: 'c-label', 'text-anchor': 'end' }, svg);
    lab.textContent = Math.round(v).toLocaleString('en-IN');
  }

  // Day boundaries (IST midnight) + a day label under each day
  const dayStarts = [];
  bl.forEach((b, i) => { if ((b.t + IST_OFFSET) % DAY === 0 || i === 0) dayStarts.push(i); });
  const perDay = Math.max(1, Math.round(DAY / step));
  const short = band * perDay < 80; // narrow screens: "1 Dec" instead of "Tue 1 Dec"
  const fmtDayLabel = short ? fmtDate : fmtDay;
  const labelEvery = Math.max(1, Math.ceil((short ? 46 : 80) / (band * perDay)));
  dayStarts.forEach((i, k) => {
    const xx = Math.round(m.left + i * band) + 0.5;
    if (i > 0) svgEl('line', { x1: xx, x2: xx, y1: m.top, y2: m.top + ih + 5, class: 'c-day' }, svg);
    if (k % labelEvery) return;
    const nextI = dayStarts[k + 1] != null ? dayStarts[k + 1] : bl.length;
    const cx = m.left + ((i + nextI) / 2) * band;
    if (cx < m.left + 20 && nextI - i < perDay / 2) return; // partial first day: too narrow to label
    const lab = svgEl('text', { x: Math.min(Math.max(cx, m.left + (short ? 18 : 28)), W - m.right - (short ? 18 : 28)), y: H - 8, class: 'c-label', 'text-anchor': 'middle' }, svg);
    lab.textContent = fmtDayLabel.format(bl[i].t).replace(/,/g, '');
  });

  // Hourly bars: small time marks under the bars at 6 a.m., 12 p.m. and 6 p.m. (IST)
  if (hourly) {
    bl.forEach((b, i) => {
      const hr = new Date(b.t + IST_OFFSET);
      if (hr.getUTCMinutes() || hr.getUTCHours() % 6 || hr.getUTCHours() === 0) return;
      const xx = Math.round(m.left + i * band) + 0.5;
      svgEl('line', { x1: xx, x2: xx, y1: m.top + ih, y2: m.top + ih + 4, class: 'c-base' }, svg);
      const lab = svgEl('text', { x: xx, y: m.top + ih + 16, class: 'c-label c-hour', 'text-anchor': 'middle' }, svg);
      lab.textContent = hourLabel(b.t).replace(/\.m\./, 'm').replace(' ', '');
    });
  }

  // Bars, coloured like a heatmap: 5 steps from pale (quiet) to deep red (busiest).
  // The ongoing block gets stripes on top: it is still filling up.
  bl.forEach((b, i) => {
    const cx = bx(i) + bw / 2;
    const lab = svgEl('text', { x: cx, class: 'c-val' + (i === busiest ? ' c-val-top' : '') + (b[K] ? '' : ' c-val-zero'), 'text-anchor': 'middle' }, svg);
    lab.textContent = b[K].toLocaleString('en-IN');
    if (!b[K]) { lab.setAttribute('y', m.top + ih - 5); return; }
    const top = y(b[K]);
    const d = roundedTop(bx(i), top, bw, m.top + ih - top, bw >= 8 ? 4 : bw / 3);
    svgEl('path', { d, class: `c-bar heat-${heatLevel(b[K], peak)}` }, svg);
    if (b.ongoing) svgEl('path', { d, class: 'c-bar-now' }, svg);
    lab.setAttribute('y', top - 6);
    svg.appendChild(lab); // keep labels above the bars
  });

  // Hover / touch / keyboard readout (read-only: no filters or zoom)
  const hl = svgEl('rect', { y: m.top, height: ih, width: band, class: 'c-hl', visibility: 'hidden' }, svg);
  svg.insertBefore(hl, svg.querySelector('.c-bar') || null);
  const tip = document.createElement('div');
  tip.className = 'c-tip';
  tip.hidden = true;
  host.appendChild(tip);
  const hit = svgEl('rect', { x: m.left, y: m.top, width: iw, height: ih, fill: 'transparent' }, svg);
  let idx = bl.length - 1;
  function show(i) {
    idx = Math.max(0, Math.min(bl.length - 1, i));
    const b = bl[idx];
    hl.setAttribute('x', m.left + idx * band); hl.setAttribute('visibility', 'visible');
    tip.innerHTML = `<strong>${signIns(b[K])}${b.ongoing ? ' so far' : ''}</strong><span>${blockRange(b.t)}</span>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    const px = bx(idx) + bw / 2;
    tip.style.left = Math.min(Math.max(px - tw / 2, 0), W - tw) + 'px';
    tip.style.top = Math.max(y(b[K]) - 64, 0) + 'px';
  }
  function hide() { hl.setAttribute('visibility', 'hidden'); tip.hidden = true; }
  function nearest(evt) {
    const r = svg.getBoundingClientRect();
    const px = ((evt.clientX - r.left) / r.width) * W;
    return Math.floor((px - m.left) / band);
  }
  hit.addEventListener('pointermove', (e) => show(nearest(e)));
  hit.addEventListener('pointerdown', (e) => show(nearest(e)));
  hit.addEventListener('pointerleave', hide);
  host.tabIndex = 0;
  host.onkeydown = (e) => {
    if (e.key === 'ArrowLeft') { show(idx - 1); e.preventDefault(); }
    if (e.key === 'ArrowRight') { show(idx + 1); e.preventDefault(); }
    if (e.key === 'Escape') hide();
  };
  host.onblur = hide;
  $('chart-scroll-hint').hidden = !scrolls;
  // When the chart scrolls sideways, pin a copy of the y-axis numbers on the left.
  const yaxis = $('chart-yaxis');
  yaxis.innerHTML = '';
  yaxis.hidden = !scrolls;
  if (scrolls) {
    const ys = svgEl('svg', { viewBox: `0 0 ${m.left} ${H}`, width: m.left, height: H }, yaxis);
    svgEl('rect', { width: m.left, height: H, class: 'c-yaxis-bg' }, ys);
    for (let i = 0; i <= ySteps; i++) {
      const v = (yMax / ySteps) * i;
      const lab = svgEl('text', { x: m.left - 8, y: Math.round(y(v)) + 4.5, class: 'c-label', 'text-anchor': 'end' }, ys);
      lab.textContent = Math.round(v).toLocaleString('en-IN');
    }
  }
  host.style.touchAction = scrolls ? 'pan-x pan-y' : '';
  if (scrolls) host.scrollLeft = host.scrollWidth; // start at the latest blocks
}

function fillChartText() {
  const bl = chartData.blocks;
  const K = 'n';
  const total = bl.reduce((a, b) => a + b[K], 0);
  const peak = Math.max(...bl.map((b) => b[K]));
  const hours = chartData.bucketMinutes / 60;
  const blockWord = hours === 1 ? 'hour' : Number.isInteger(hours) ? `${hours}-hour block` : `${chartData.bucketMinutes}-minute block`;
  const parts = [`Each bar shows how many students signed in during one ${blockWord} (IST).`];
  if (bl.some((b) => b.ongoing && b[K] > 0)) parts[0] += ` The striped bar is the ${hours === 1 ? 'hour' : 'block'} happening now.`;
  if (peak > 0) {
    const b = bl.find((x) => x[K] === peak);
    parts.push(`Busiest so far: ${blockRange(b.t)}, with ${signIns(peak)}.`);
  }
  // Time-of-day breakdown: only when blocks fit inside the 6-hour parts of the day
  const tod = $('chart-tod');
  if (total > 0 && 360 % chartData.bucketMinutes === 0) {
    const sums = [0, 0, 0, 0];
    bl.forEach((b) => { sums[todIndex(b.t)] += b[K]; });
    const top = sums.indexOf(Math.max(...sums));
    parts.push(`Across all days, most people sign in during the ${TOD[top].name.toLowerCase()} (${TOD[top].range}).`);
    tod.innerHTML = TOD.map((g, i) => {
      const pct = Math.round((sums[i] / total) * 100);
      return `<li class="${i === top ? 'top' : ''}"><span class="tod-name">${g.name}</span><span class="tod-range">${g.range}</span>` +
        `<span class="tod-bar" aria-hidden="true"><span class="heat-${heatLevel(sums[i], Math.max(...sums))}" style="width:${pct}%"></span></span>` +
        `<span class="tod-val"><strong>${pct}%</strong> · ${signIns(sums[i])}</span></li>`;
    }).join('');
    tod.hidden = false;
  } else {
    tod.hidden = true;
  }
  $('chart-summary').textContent = parts.join(' ');
  $('chart-rows').innerHTML = bl.slice().reverse().map((b) =>
    `<tr><td>${blockRange(b.t)}${b.ongoing ? ' (so far)' : ''}</td><td>${b[K].toLocaleString('en-IN')}</td></tr>`).join('');
}

// Show the bars, or a short note while the chosen series has nothing to show yet
function renderChart() {
  const bl = (chartData && chartData.blocks) || [];
  const empty = !bl.some((b) => b.n > 0);
  $('chart-empty').hidden = !empty;
  for (const id of ['chart-wrap', 'chart-foot', 'chart-summary']) $(id).hidden = empty;
  if (empty) { $('chart-tod').hidden = true; $('chart-rows').innerHTML = ''; return; }
  fillChartText();
  drawChart();
}

async function loadChart() {
  if (locked) return;
  try {
    const data = await api('/api/history');
    if (!data.enabled) { $('chart-box').hidden = true; return; }
    $('chart-box').hidden = false;
    const changed = !chartData || JSON.stringify(chartData.blocks) !== JSON.stringify(data.blocks);
    chartData = data;
    if (changed) renderChart();
  } catch (e) { /* keep last chart */ }
}
setInterval(loadChart, 60000);
if (window.ResizeObserver) {
  let lastW = 0;
  new ResizeObserver((entries) => {
    const w = Math.round(entries[0].contentRect.width);
    if (w !== lastW) { lastW = w; drawChart(); }
  }).observe($('chart'));
}

// ---------- Carlos the site doggo (thank-you after every sign-in) ----------
let doggoLastFocus = null;
function showDoggo() {
  const el = $('doggo');
  doggoLastFocus = document.activeElement;
  el.hidden = false;
  el.classList.remove('play'); void el.offsetWidth; el.classList.add('play');
  setTimeout(() => $('doggo-close').focus(), 50);
}
function hideDoggo() {
  $('doggo').hidden = true;
  $('doggo').classList.remove('play');
  if (doggoLastFocus && doggoLastFocus.focus) doggoLastFocus.focus();
}
$('doggo-close').addEventListener('click', hideDoggo);
$('doggo').addEventListener('click', (e) => { if (e.target === $('doggo')) hideDoggo(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('doggo').hidden) hideDoggo(); });
// Tapping Carlos makes him yip again
document.querySelector('.doggo-stage').addEventListener('click', () => {
  const el = $('doggo'); el.classList.remove('play'); void el.offsetWidth; el.classList.add('play');
});

// ---------- Give Carlos a bone (hover makes him hopeful; tap or click feeds him) ----------
(function () {
  const btn = $('treat-carlos');
  const wrap = btn.closest('.treat-wrap');
  const tip = $('treat-tip');
  const ASK = 'Got a bone for Carlos? Tap to give him one!';
  const THANKS = ['Crunch crunch! Carlos loves his bone. Thank you!', 'Another bone?! Best. Day. Ever.', 'Carlos is a very happy doggo right now.'];
  let n = 0, t = null, t2 = null;
  function feed() {
    tip.textContent = THANKS[Math.min(n, THANKS.length - 1)];
    n += 1;
    wrap.classList.remove('fed'); void wrap.offsetWidth; wrap.classList.add('fed');
    clearTimeout(t); clearTimeout(t2);
    t = setTimeout(() => wrap.classList.remove('fed'), 3600);
    t2 = setTimeout(() => { tip.textContent = ASK; }, 4000); // after the bubble has faded
  }
  btn.addEventListener('click', feed);
})();


// ---------- Part 1 pace ----------
// The course published when each of Part 1's 606 players first answered. part1-pace.json holds,
// for every 15 minutes before Part 1's deadline, the share of those players who had already
// answered. Here that curve is lined up with Part 2's deadline, so it updates as time passes.
const fmtWhen = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

function paceShare(h) {
  if (!pace) return null;
  if (h <= 0) return 1;
  const i = h / pace.stepHours;
  const a = pace.share;
  if (i >= a.length - 1) return 0;
  const lo = Math.floor(i), t = i - lo;
  return a[lo] + (a[lo + 1] - a[lo]) * t;
}
function fmtLeft(h) {
  const mins = Math.max(0, Math.round(h * 60));
  if (mins % 60 === 0 && mins >= 120 && mins <= 2880) return `${mins / 60} hours`;
  const d = Math.floor(mins / 1440), hh = Math.floor((mins % 1440) / 60), mm = mins % 60;
  if (d) return `${d} day${d === 1 ? '' : 's'} ${hh} h`;
  if (hh) return `${hh} h ${String(mm).padStart(2, '0')} m`;
  return `${mm} min`;
}
const pctText = (x) => `${Math.round(x * 100)}%`;

function renderPace() {
  if (!pace || !config) return;
  try { renderPaceUnsafe(); } catch (e) { $('pace-box').hidden = true; } // never break the rest of the page
}
function validPace(d) {
  const a = d && d.share;
  return Array.isArray(a) && a.length > 10 && a[0] === 1 && a[a.length - 1] === 0
    && typeof d.stepHours === 'number' && d.stepHours > 0 && typeof d.durationHours === 'number' && d.durationHours > 0
    && a.every((v, i) => typeof v === 'number' && v >= 0 && v <= 1 && (i === 0 || v <= a[i - 1]));
}
function renderPaceUnsafe() {
  if (!Number.isFinite(closeAt())) { $('pace-box').hidden = true; return; }
  const hLeft = (closeAt() - nowMs()) / 3600000;
  const dur = pace.durationHours;
  const now = $('pace-now');
  const s24 = paceShare(24), s3 = paceShare(3), s48 = paceShare(48);
  if (hLeft <= 0) {
    now.innerHTML = `<p class="pace-lead">Part&nbsp;2 has closed.</p>
      <p>For comparison: in Part&nbsp;1, <strong>${pctText(1 - s24)}</strong> of players answered in the final 24 hours, and <strong>${pctText(1 - s3)}</strong> in the last 3 hours.</p>`;
  } else if (hLeft > dur) {
    const startsAt = closeAt() - dur * 3600000;
    now.innerHTML = `<p class="pace-lead">${fmtLeft(hLeft)} left. Part&nbsp;1 lasted only ${Math.round(dur)} hours in all, so the live comparison starts on <strong>${fmtWhen.format(startsAt)} IST</strong>.</p>
      <ul class="pace-stats">
        <li><b>${pctText(s48)}</b><span>of Part&nbsp;1&rsquo;s players had answered with 2 days left</span></li>
        <li><b>${pctText(s24)}</b><span>had answered with 1 day left</span></li>
        <li><b>${pctText(s3)}</b><span>had answered with 3 hours left</span></li>
      </ul>`;
  } else {
    const sh = paceShare(hLeft);
    const mult = sh >= 0.1 ? (1 / sh) : null;
    now.innerHTML = `<p class="pace-big"><b>${pctText(sh)}</b><span>of Part&nbsp;1&rsquo;s players had already answered with <strong>${fmtLeft(hLeft)}</strong> left. The other ${pctText(1 - sh)} answered after that.</span></p>` +
      (mult ? `<p class="pace-mult">If Part&nbsp;2 followed the same pace, the real number of students who have answered right now would grow about <strong>&times;${mult.toFixed(2)}</strong> by the deadline. (Apply it to the real number, not to the count on this site, which only includes students who signed in.)</p>`
            : '<p class="pace-mult">So few Part&nbsp;1 players had answered at this point that a multiplier would mean little.</p>');
  }

  // Applied to the official checkpoint number, once the course announces it
  const cpLeft = (closeAt() - (new Date(config.checkpoint).getTime() + 1000)) / 3600000;
  const sCp = paceShare(cpLeft);
  const cp = lastCheckpoint;
  const box = $('pace-cp');
  box.hidden = false;
  const official = cp && cp.passed ? Number(cp.official) : NaN;
  if (Number.isInteger(official) && official > 0 && sCp > 0.05) {
    const est = Math.round(official / sCp / 10) * 10;
    box.innerHTML = `<p class="label">Applied to Saturday&rsquo;s official count</p>
      <p class="pace-calc"><b>${official.toLocaleString('en-IN')}</b> <span>&divide;</span> <b>${sCp.toFixed(3)}</b> <span>&asymp;</span> <b class="pace-est">${est.toLocaleString('en-IN')}</b></p>
      <p>The course&rsquo;s official count with ${fmtLeft(cpLeft)} left, divided by the share of Part&nbsp;1&rsquo;s players who had answered with the same time left. That&rsquo;s roughly where Part&nbsp;2 would end <em>if</em> it followed Part&nbsp;1&rsquo;s pace exactly.</p>
      <p class="fine">If more people answer early this time (for example, because of the announcement), the real number would be lower than this. If more leave it to the last day, higher. It&rsquo;s one ingredient, not the answer.</p>`;
  } else {
    box.innerHTML = `<p class="label">On Saturday</p>
      <p>The course will announce the official count with ${fmtLeft(cpLeft)} to go. In Part&nbsp;1, <strong>${pctText(sCp)}</strong> of players had answered with that much time left. Once the number is out, this section will show what Part&nbsp;1&rsquo;s pace would make of it.</p>`;
  }
  drawPace(hLeft, cpLeft);
}

function drawPace(hLeft, cpLeft) {
  const host = $('pace-chart');
  const maxH = Math.ceil(pace.durationHours / 12) * 12;
  const W = Math.max(280, host.clientWidth), H = W < 520 ? 210 : 250;
  const m = { top: 26, right: 14, bottom: 30, left: 40 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const x = (h) => m.left + (1 - h / maxH) * iw;
  const y = (v) => m.top + (1 - v) * ih;
  host.innerHTML = '';
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img',
    'aria-label': `Line chart: share of Part 1 players who had answered, by time left. ${pctText(paceShare(48))} with 2 days left, ${pctText(paceShare(24))} with 1 day left, ${pctText(paceShare(3))} with 3 hours left.` }, host);
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    svgEl('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v), class: v ? 'c-grid' : 'c-base' }, svg);
    svgEl('text', { x: m.left - 8, y: y(v) + 4, class: 'c-label', 'text-anchor': 'end' }, svg).textContent = `${v * 100}%`;
  }
  for (const [h, t] of [[72, '3 days left'], [48, '2 days'], [24, '1 day'], [0, 'Deadline']]) {
    if (h > maxH) continue;
    svgEl('text', { x: x(h), y: H - 8, class: 'c-label', 'text-anchor': h === 0 ? 'end' : 'middle' }, svg).textContent = t;
  }
  // checkpoint marker
  if (cpLeft > 0 && cpLeft < maxH) {
    svgEl('line', { x1: x(cpLeft), x2: x(cpLeft), y1: m.top - 6, y2: m.top + ih, class: 'pace-cpline' }, svg);
    svgEl('text', { x: x(cpLeft) - 6, y: m.top - 10, class: 'c-label pace-cplabel', 'text-anchor': 'end' }, svg).textContent = 'Saturday checkpoint';
  }
  // Part 1 curve
  const pts = [];
  for (let i = Math.min(pace.share.length - 1, Math.round(maxH / pace.stepHours)); i >= 0; i--) {
    const h = i * pace.stepHours;
    pts.push(`${x(h).toFixed(1)},${y(pace.share[i] || 0).toFixed(1)}`);
  }
  svgEl('path', { d: `M${x(maxH)},${y(0)} L${pts.join(' L')} L${x(0)},${y(0)} Z`, class: 'pace-area' }, svg);
  svgEl('path', { d: `M${pts.join(' L')}`, class: 'pace-line' }, svg);
  // "Now" marker
  if (hLeft > 0 && hLeft <= maxH) {
    const sh = paceShare(hLeft);
    svgEl('line', { x1: x(hLeft), x2: x(hLeft), y1: y(sh), y2: y(0), class: 'pace-nowline' }, svg);
    svgEl('circle', { cx: x(hLeft), cy: y(sh), r: 7, class: 'pace-dot' }, svg);
    const right = x(hLeft) > W - 120;
    svgEl('text', { x: x(hLeft) + (right ? -12 : 12), y: y(sh) - 10, class: 'pace-nowlabel', 'text-anchor': right ? 'end' : 'start' }, svg).textContent = `Now · ${pctText(sh)}`;
  } else if (hLeft > maxH) {
    svgEl('text', { x: m.left + 8, y: m.top + 14, class: 'pace-nowlabel' }, svg).textContent = `Now: ${fmtLeft(hLeft)} left (off the chart) →`;
  }
}

// Only for signed-in, counted students (the server checks too); loaded once the count unlocks.
function loadPace() {
  if (pace) return;
  fetch('/api/pace').then((r) => (r.ok ? r.json() : r.status === 403 ? 'locked' : null)).then((d) => {
    if (d === 'locked') return;
    if (!validPace(d)) { $('pace-box').hidden = true; return; }
    pace = d;
    renderPace();
  }).catch(() => { $('pace-box').hidden = true; });
}
setInterval(renderPace, 60000);
if (window.ResizeObserver) {
  let lastPW = 0;
  new ResizeObserver((e) => { const w = Math.round(e[0].contentRect.width); if (w !== lastPW) { lastPW = w; renderPace(); } }).observe($('pace-chart'));
}


// ---------- Forecast (computed on the server; shown only after the checkpoint count is set) ----------
function renderForecast(f, officialAnswer) {
  const box = $('forecast-box');
  const ok = f && [f.low, f.high, f.center, f.nowcast, f.official, f.shareByNow].every((v) => typeof v === 'number' && Number.isFinite(v)) && f.low <= f.high;
  if (!ok) { box.hidden = true; return; }
  try {
    const n = (x) => Math.round(x).toLocaleString('en-IN');
    box.hidden = false;
    $('fc-label').textContent = f.final ? 'Final forecast' : 'Forecast';
    $('fc-live').hidden = !!f.final;
    $('fc-low').textContent = n(f.low);
    $('fc-high').textContent = n(f.high);
    $('fc-sub').innerHTML = `${f.final ? 'was the likely range' : 'is the likely range'} for how many will have answered by Sun 13 Dec, 11:59:59 p.m. IST. Middle estimate: <strong>about ${n(f.center)}</strong>.`;
    // Range bar
    const lo = Math.min(f.official, f.low) * 0.9, hi = f.high * 1.08, pos = (v) => ((v - lo) / (hi - lo)) * 100;
    $('fc-band').style.left = pos(f.low) + '%';
    $('fc-band').style.width = (pos(f.high) - pos(f.low)) + '%';
    $('fc-mid').style.left = pos(f.center) + '%';
    // How it's worked out
    const steps = [`The course&rsquo;s official count on Saturday: <b>${n(f.official)}</b>.`];
    steps.push(f.usedSignIns
      ? `Sign-ins here grew <b>&times;${f.growth.toFixed(2)}</b> since then (${n(f.trackerAtCp)} &rarr; ${n(f.trackerNow)})${f.growthCapped ? ', capped at &times;3' : ''}, so roughly <b>${n(f.nowcast)}</b> have answered ${f.final ? 'by the deadline' : 'by now'}.`
      : 'Too few people had signed in here by Saturday to measure growth, so this starts from the Saturday number.');
    steps.push(f.final || f.hoursLeft <= 0
      ? `Tracking has closed, so nothing is left to project: ${n(f.nowcast)} is the estimate.`
      : `In Part&nbsp;1, <b>${Math.round(f.shareByNow * 100)}%</b> of players had answered with ${fmtLeft(f.hoursLeft)} left. ${n(f.nowcast)} &divide; ${f.shareByNow.toFixed(2)} &asymp; <b>${n(f.center)}</b>.`);
    $('fc-steps').innerHTML = steps.map((x) => `<li>${x}</li>`).join('');
    const ans = Number(officialAnswer);
    $('fc-result').hidden = !(Number.isInteger(ans) && ans > 0);
    if (!$('fc-result').hidden) {
      const inRange = ans >= f.low && ans <= f.high;
      $('fc-result').innerHTML = `Official answer: <strong>${n(ans)}</strong>. The ${f.final ? 'final ' : ''}forecast range was ${n(f.low)}&ndash;${n(f.high)}${inRange ? ', so the answer landed inside it' : ', so the answer landed outside it'}.`;
    }
  } catch (e) { box.hidden = true; }
}
