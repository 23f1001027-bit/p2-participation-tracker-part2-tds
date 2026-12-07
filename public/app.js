'use strict';

const $ = (id) => document.getElementById(id);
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

function trackingStopped() {
  return config && Date.now() >= new Date(config.deadline).getTime();
}

$('logout').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  try { localStorage.removeItem('p2t_first_name'); } catch {}
  if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
  await loadMe();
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
const fmtStamp = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
function stampText(iso, stopped) {
  if (!iso) return stopped ? '' : 'No sign-ins yet. Be the first!';
  return (stopped ? 'The final sign in was ' : 'Latest sign-in: ') + fmtStamp.format(new Date(iso)) + ' IST';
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

// ---------- Unique visitors ----------
function renderViews(views, count, stopped) {
  if (typeof views !== 'number') return;
  $('visitors').hidden = false;
  $('views-num').textContent = views.toLocaleString('en-IN');
  $('views-noun').textContent = views === 1 ? (stopped ? 'person had' : 'person has') : (stopped ? 'people had' : 'people have');
  // Signed-in students are almost always visitors too, so this share is meaningful once there are a few.
  $('views-share').textContent = views >= 10 && count <= views
    ? ` · ${Math.round((count / views) * 100)}% of them signed in` : '';
}

// Count this browser once (the server ignores repeats). Bots that don't run JavaScript never call it.
async function countView() {
  try { await api('/api/view', { method: 'POST', body: '{}' }); } catch (e) { /* not important */ }
}

async function refreshCount() {
  try {
    const { count, lastSignIn, views, deadlinePassed, checkpoint, officialAnswer } = await api('/api/count');
    animateCount(count);
    renderViews(views, count, deadlinePassed || trackingStopped());
    const stopped = deadlinePassed || trackingStopped();
    $('updated').textContent = stampText(lastSignIn, stopped);
    renderCheckpoint(checkpoint, count, stopped);
    renderOfficial(officialAnswer);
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
  if (Date.now() > new Date(config.deadline).getTime()) {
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
    animateCount(r.count);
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
  const left = Math.max(0, new Date(config.deadline).getTime() - Date.now());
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
    for (const id of ['view-login', 'view-app', 'user', 'share']) $(id).hidden = true;
    $('gsi-button').innerHTML = '';
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.cancel();
    $('banner').textContent = 'Tracking stopped at 11:59:59 p.m. IST · This is not the official count';
    document.body.classList.add('is-stopped');
    return;
  }
  me = await api('/api/me');
  $('view-stopped').hidden = true;
  $('view-login').hidden = me.loggedIn;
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
  config = await api('/api/config');
  $('domain-label').textContent = '@' + config.domain;
  await countView();
  loadChart();
  await Promise.all([loadMe(), refreshCount()]);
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
  showError($('login-error'), 'Could not reach the server. Refresh in a moment (the free server takes ~30s to wake up).');
});

// ---------- Spread the word ----------
(function setupShare() {
  const url = location.origin + '/';
  const text = 'Participation Guess 2 is live! How many of us will answer this time? '
    + 'See the live count, and add yourself once you\'ve answered in the bot (IITM BS students only):';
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
// Which series the chart shows: 'n' = sign-ins, 'v' = new unique visitors
let chartKey = 'n';
let chartAnimate = true; // bars grow in on first draw and when the series changes
const SERIES = {
  n: { one: 'sign-in', many: 'sign-ins', col: 'Sign-ins', what: 'students signed in' },
  v: { one: 'new visitor', many: 'new visitors', col: 'New visitors', what: 'new unique visitors opened the page' },
};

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
function signIns(n) { const u = SERIES[chartKey]; return n.toLocaleString('en-IN') + ' ' + (n === 1 ? u.one : u.many); }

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
  const K = chartKey;
  host.innerHTML = '';
  host.classList.toggle('chart-grow', chartAnimate);
  chartAnimate = false;
  const m = { top: 24, right: 8, bottom: 30, left: 36 };
  // Every bar carries its number, so keep bars at least MIN_BAND wide; on a narrow
  // screen the chart scrolls sideways instead of squashing the labels.
  const MIN_BAND = 24;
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
    'aria-label': `Bar chart of ${SERIES[K].many} per ${chartData.bucketMinutes / 60}-hour block, from ${fmtFull.format(bl[0].t)}.` +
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
  const K = chartKey;
  const total = bl.reduce((a, b) => a + b[K], 0);
  const peak = Math.max(...bl.map((b) => b[K]));
  const hours = chartData.bucketMinutes / 60;
  const blockWord = Number.isInteger(hours) ? `${hours}-hour block` : `${chartData.bucketMinutes}-minute block`;
  const parts = [`Each bar shows how many ${SERIES[K].what} during one ${blockWord} (IST).`];
  if (bl.some((b) => b.ongoing && b[K] > 0)) parts[0] += ' The striped bar is the block happening now.';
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
    parts.push(`Across all days, most of them came during the ${TOD[top].name.toLowerCase()} (${TOD[top].range}).`);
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
  const empty = !bl.some((b) => b[chartKey] > 0);
  $('chart-empty').hidden = !empty;
  for (const id of ['chart-wrap', 'chart-foot', 'chart-summary']) $(id).hidden = empty;
  if (empty) { $('chart-tod').hidden = true; $('chart-rows').innerHTML = ''; return; }
  fillChartText();
  drawChart();
}

async function loadChart() {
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
document.querySelectorAll('.series .seg').forEach((btn) => btn.addEventListener('click', () => {
  if (btn.dataset.series === chartKey) return;
  chartKey = btn.dataset.series;
  document.querySelectorAll('.series .seg').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
  $('chart-col').textContent = SERIES[chartKey].col;
  $('chart-empty').textContent = chartKey === 'n' ? 'The first bar appears with the first sign-in. Check back soon.' : 'No visitors yet.';
  chartAnimate = true;
  renderChart();
}));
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

// ---------- Head pats for Carlos (hover on desktop, tap on phones) ----------
(function () {
  const btn = $('pat-carlos');
  const wrap = btn.closest('.pat-wrap');
  let t = null;
  function pat() {
    wrap.classList.remove('patted'); void wrap.offsetWidth; wrap.classList.add('patted');
    clearTimeout(t);
    t = setTimeout(() => wrap.classList.remove('patted'), 2600);
  }
  btn.addEventListener('click', pat);
  btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pat(); });
})();
