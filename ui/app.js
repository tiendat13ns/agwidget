const { invoke } = window.__TAURI__.core;
const win = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
const kind = win.label;
const main = document.getElementById('w');
document.body.dataset.w = kind;

let look = Look.DEFAULTS;
function applyLook(l) {
  look = { ...Look.DEFAULTS, ...l };
  Look.apply(look, document.body);
  document.body.style.setProperty('--c', Look.color(look, kind));
  drawGlass();
}

const pad = n => String(n).padStart(2, '0');
const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const paint = html => { if (main.dataset.html !== html) { main.innerHTML = html; main.dataset.html = html; } };

// ---------- Claude ----------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const md = d => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const R = 30, LEN = 2 * Math.PI * R;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function resetText(d) {
  const now = new Date();
  if (key(d) === key(now)) return hm(d);
  return `${DAYS[d.getDay()]} ${hm(d)}`;
}

async function drawClaude() {
  let data;
  try { data = JSON.parse(await invoke('claude_usage')); }
  catch { return paint('<header><h1>Claude</h1></header><p class="note mut">No data yet. Open Claude Code once to get started.</p>'); }
  const ring = (kind, name) => {
    const l = data.limits?.find(x => x.kind === kind);
    const reset = l?.resetsAt && new Date(l.resetsAt);
    const over = reset && reset <= new Date();          // past the reset time, no newer reading yet
    const p = !l ? 0 : over ? 0 : Math.round(l.percentUsed);
    const sub = !l ? 'no data' : over ? 'just reset' : reset ? `resets ${resetText(reset)}` : '';
    const off = LEN * (1 - Math.min(p, 100) / 100);
    return `<div class="ring"><div><strong>${name}</strong><span class="mut">${sub}</span></div><svg viewBox="0 0 68 68"><circle cx="34" cy="34" r="${R}"/>
      ${p > 0 ? `<circle class="val" cx="34" cy="34" r="${R}" transform="rotate(-90 34 34)" stroke-dasharray="${LEN}" stroke-dashoffset="${off}"/>` : ''}
      <text x="34" y="35">${p}%</text></svg></div>`;
  };
  const at = new Date(data.updatedAt);
  const when = key(at) === key(new Date()) ? hm(at) : `${md(at)}, ${hm(at)}`;
  paint(`<header><h1>Claude</h1></header><div class="rings">${ring('five_hour', '5 hours')}${ring('seven_day', 'Week')}</div>
    <footer class="mut"><span>updated ${when}</span></footer>`);
}

// ---------- Clock ----------
function startClock() {
  const at = (r, deg) => [50 + r * Math.sin(deg * Math.PI / 180), 50 - r * Math.cos(deg * Math.PI / 180)].map(v => v.toFixed(2));
  let face = '';
  for (let i = 0; i < 60; i++) {
    const [[x1, y1], [x2, y2]] = [at(47.5, i * 6), at(i % 5 ? 45.5 : 43.5, i * 6)];
    face += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${i % 5 ? 'tick' : 'tick hour'}"/>`;
  }
  for (let n = 1; n <= 12; n++) { const [x, y] = at(36.5, n * 30); face += `<text x="${x}" y="${y}">${n}</text>`; }
  main.innerHTML = `<svg class="clock" viewBox="0 0 100 100" role="img" aria-label="Clock"><circle class="face" cx="50" cy="50" r="50"/>${face}
    <path class="hand h" d="M50 50V27"/><path class="hand m" d="M50 50V13"/>
    <g class="s"><path d="M50 60V9"/><circle cx="50" cy="50" r="2.6"/></g><circle class="pin" cx="50" cy="50" r="1"/></svg>`;
  const [h, m, s] = ['.h', '.m', '.s'].map(c => main.querySelector(c));
  const turn = (el, deg) => el.setAttribute('transform', `rotate(${deg} 50 50)`);
  (function tick() {
    const d = new Date(), sec = d.getSeconds(), min = d.getMinutes() + sec / 60;
    turn(s, sec * 6); turn(m, min * 6); turn(h, (d.getHours() % 12 + min / 60) * 30);
    setTimeout(tick, 1005 - d.getMilliseconds());      // just after the next full second
  })();
}

// ---------- Battery ----------
async function drawBattery() {
  const b = await invoke('battery');
  if (!b) return paint('<p class="note mut">No battery on this PC.</p>');
  const t = b.seconds_left, len = 2 * Math.PI * 42;
  const left = t == null ? 'On battery' : t < 3600 ? `${Math.max(1, Math.round(t / 60))} min left` : `${Math.floor(t / 3600)}h ${pad(Math.floor(t % 3600 / 60))}m left`;
  const text = b.charging ? 'Charging' : b.plugged ? 'Plugged in' : left;
  paint(`<svg class="batt${b.percent <= 20 && !b.plugged ? ' low' : ''}" viewBox="0 0 100 100"><circle cx="50" cy="50" r="42"/>
      ${b.percent ? `<circle class="val" cx="50" cy="50" r="42" transform="rotate(-90 50 50)" stroke-dasharray="${len}" stroke-dashoffset="${len * (1 - b.percent / 100)}"/>` : ''}
      <path class="laptop" d="M33 37.5a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3V57H33zM27 61h46"/>
      ${b.plugged ? '<path class="bolt" d="M53.5-1 42 11.500h6.500L46.500 20 58 7.500h-6.500z"/>' : ''}</svg>
    <div class="pct"><b>${b.percent}%</b><span class="mut">${text}</span></div>`);
}

// ---------- GitHub / GitLab ----------
const WEEKS = 20;

// -> { 'YYYY-MM-DD': [count, level 0-4] }
function parseGithub(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html'), days = {}, tips = {};
  doc.querySelectorAll('tool-tip[for]').forEach(t => { tips[t.getAttribute('for')] = t.textContent; });
  doc.querySelectorAll('td[data-date]').forEach(td => {
    const n = parseInt((tips[td.id] || '').replace(/,/g, ''), 10) || 0;
    days[td.dataset.date] = [n, +td.dataset.level || 0];
  });
  if (!Object.keys(days).length) throw new Error('GitHub changed its page layout');
  return days;
}
function parseGitlab(text) {
  const data = JSON.parse(text), days = {};
  let counts = data;
  if (Array.isArray(data)) {          // event dates (token) -> count per local day
    counts = {};
    for (const t of data) { const k = key(new Date(t)); counts[k] = (counts[k] || 0) + 1; }
  }
  for (const [d, n] of Object.entries(counts)) days[d] = [n, n < 1 ? 0 : n < 10 ? 1 : n < 20 ? 2 : n < 30 ? 3 : 4];
  return days;
}

let loadedAt = 0;
async function loadContrib() {
  try {
    const text = await invoke('contributions', { after: key(addDays(new Date(), -366)) });
    const days = kind === 'github' ? parseGithub(text) : parseGitlab(text);
    localStorage.days = JSON.stringify({ at: Date.now(), days });
    loadedAt = Date.now();
    drawContrib();
  } catch (e) { drawContrib(String(e?.message || e)); }
}

function drawContrib(error) {
  const name = kind === 'github' ? 'GitHub' : 'GitLab';
  const note = t => paint(`<header><h1>${name}</h1></header><p class="note mut">${t}</p>`);
  if (error === 'config') return note('No account yet. Add it in <u data-settings>Settings</u>.');
  const badToken = 'GitLab rejected the token. Add a new one in <u data-settings>Settings</u>.';
  let saved; try { saved = JSON.parse(localStorage.days); } catch { /* never loaded */ }
  if (!saved) return note(error === 'token' ? badToken : error ? `Could not load: ${esc(error)}` : 'Loading…');
  const { days, at } = saved;
  if (kind === 'gitlab' && !Object.keys(days).length)
    return note(error === 'token' ? badToken : 'No public activity. To count private projects, add a token in <u data-settings>Settings</u>.');

  const today = new Date(), count = d => days[key(d)]?.[0] || 0;
  const start = addDays(today, -today.getDay() - 7 * (WEEKS - 1));   // weeks start on Sunday, like GitHub
  let cells = '';
  for (let d = start; d <= today; d = addDays(d, 1)) {
    cells += `<i data-l="${days[key(d)]?.[1] || 0}" title="${md(d)}: ${plural(count(d), 'contribution')}"></i>`;
  }
  let streak = 0;
  for (let d = count(today) ? today : addDays(today, -1); count(d); d = addDays(d, -1)) streak++;
  const total = Object.values(days).reduce((s, [n]) => s + n, 0);
  paint(`<header><h1>${name}</h1><span class="mut"><b>${total.toLocaleString('en')}</b> in the last year</span></header>
    <div class="grid">${cells}</div>
    <footer class="mut"><span>Today <b>${count(today)}</b></span><span>${error === 'token' ? 'token expired' : error ? `offline, data from ${hm(new Date(at))}` : `Streak <b>${plural(streak, 'day')}</b>`}</span></footer>`);
}

// ---------- Frosted glass: redraw the part of the wallpaper behind the widget ----------
const glass = document.getElementById('glass');
let wp = null, bmp = null, wpId = '';

async function loadWallpaper() {
  try {
    const next = await invoke('wallpaper'), id = `${next.path}|${next.modified}|${next.screen}|${next.fit}`;
    if (id === wpId) return;
    const blob = new Blob([await invoke('wallpaper_image')]);
    const full = await createImageBitmap(blob);
    // keep a small copy: it gets blurred anyway, and this saves RAM
    const k = Math.min(1, 640 / full.width);
    bmp?.close();
    bmp = await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'medium' });
    full.close();
    wp = next; wpId = id;
    drawGlass();
  } catch { /* wallpaper unreadable: the tint layer still shows */ }
}

async function drawGlass() {
  // no blur: leave the window clear, so the real desktop shows through
  if (!bmp || !look.blur) { glass.width = glass.height = 1; return; }
  const pos = await win.outerPosition(), dpr = devicePixelRatio;
  const w = innerWidth, h = innerHeight, [sx, sy, sw, sh] = wp.screen;
  glass.width = w; glass.height = h;
  const g = glass.getContext('2d');
  let iw = sw, ih = sh;
  if (wp.fit !== 2) {
    const k = (wp.fit === 3 ? Math.min : Math.max)(sw / bmp.width, sh / bmp.height);
    iw = bmp.width * k; ih = bmp.height * k;
  }
  g.beginPath(); g.roundRect(0, 0, w, h, look.radius); g.clip();
  g.filter = `blur(${look.blur}px) saturate(1.5)`;
  g.drawImage(bmp, (sx + (sw - iw) / 2 - pos.x) / dpr, (sy + (sh - ih) / 2 - pos.y) / dpr, iw / dpr, ih / dpr);
}

// ---------- Drag, double-click, timers ----------
let down = null;
addEventListener('mousedown', e => { if (e.button === 0 && !e.target.closest('u')) down = [e.screenX, e.screenY]; });
addEventListener('mouseup', () => { down = null; });
addEventListener('mousemove', e => {
  if (down && Math.hypot(e.screenX - down[0], e.screenY - down[1]) > 4) { down = null; win.startDragging(); }
});
addEventListener('dblclick', e => e.target.closest('u') || invoke('open_page'));
addEventListener('click', e => { if (e.target.closest('[data-settings]')) invoke('open_settings'); });
addEventListener('contextmenu', e => e.preventDefault());

let raf = 0;
win.listen('moved', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { drawGlass(); loadWallpaper(); }); });
win.listen('refresh', e => {
  if (e.payload) localStorage.removeItem('days');   // accounts changed
  kind === 'claude' ? drawClaude() : kind === 'battery' ? drawBattery() : kind !== 'clock' && loadContrib();
  loadWallpaper();
});

win.listen('look', e => applyLook(e.payload));
Look.mq.addEventListener('change', () => applyLook(look));
addEventListener('resize', drawGlass);

applyLook(look);
invoke('get_look').then(applyLook);
loadWallpaper();
setInterval(loadWallpaper, 20e3);
if (kind === 'claude') {
  drawClaude(); setInterval(drawClaude, 10e3);
} else if (kind === 'clock') startClock();
else if (kind === 'battery') { drawBattery(); setInterval(drawBattery, 5e3); }
else {
  drawContrib(); loadContrib();
  // reload every 30 minutes; after an error, retry the next minute
  setInterval(() => { if (Date.now() - loadedAt > 30 * 60e3) loadContrib(); }, 60e3);
}
