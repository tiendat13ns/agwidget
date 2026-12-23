// One desktop widget window. The window label says which widget it is.
const { invoke } = window.__TAURI__.core;
const win = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
const kind = win.label;
const card = document.getElementById('w');
const contributions = kind === 'github' || kind === 'gitlab';

let look = Look.DEFAULTS, state = {}, loadedAt = 0;
const render = () => Widgets.paint(card, kind, state, innerWidth, innerHeight, look);

function applyLook(l) {
  look = { ...Look.DEFAULTS, ...l };
  Look.apply(look, document.body);
  document.body.style.setProperty('--c', Look.color(look, kind));
  if (kind === 'claude' && state.data) render();   // rings or bars
  drawGlass();
}
async function reload() {
  state = await Widgets.load(kind);
  if (!state.error) loadedAt = Date.now();
  render();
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

// ---------- Mouse: drag to move, double-click to open, right-click for options ----------
let down = null;
addEventListener('mousedown', e => { if (e.button === 0 && !e.target.closest('u')) down = e; });
addEventListener('mouseup', () => { down = null; });
addEventListener('mousemove', e => {
  if (!down || Math.hypot(e.screenX - down.screenX, e.screenY - down.screenY) <= 4) return;
  const px = v => Math.round(v * devicePixelRatio);
  invoke('start_drag', { x: px(down.clientX), y: px(down.clientY) });
  down = null;
});
addEventListener('dblclick', e => e.target.closest('u') || invoke('open_page', { kind }));
addEventListener('click', e => { if (e.target.closest('[data-settings]')) invoke('open_settings', { page: kind }); });
addEventListener('contextmenu', e => { e.preventDefault(); invoke('widget_menu'); });

// shown once, on whichever widget is hovered first
document.documentElement.addEventListener('mouseenter', () => {
  if (localStorage.hinted) return;
  localStorage.hinted = 1;
  const hint = Object.assign(document.createElement('div'), { id: 'hint', textContent: 'Drag to move, right-click for options' });
  document.body.append(hint);
  setTimeout(() => hint.remove(), 5e3);
});

// ---------- Events and timers ----------
let raf = 0;
win.listen('moved', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { drawGlass(); loadWallpaper(); }); });
win.listen('refresh', e => { if (e.payload) Widgets.forget(kind); reload(); loadWallpaper(); });   // payload: accounts changed
win.listen('look', e => applyLook(e.payload));
Look.mq.addEventListener('change', () => applyLook(look));
addEventListener('resize', () => { render(); drawGlass(); });

applyLook(look);
invoke('get_look').then(applyLook);
loadWallpaper();
setInterval(loadWallpaper, 20e3);
if (contributions) state = { data: Widgets.cached(kind) };
if (contributions || kind === 'clock') render();
if (kind === 'clock') {
  (function next() { Widgets.tick(card); setTimeout(next, 1005 - new Date().getMilliseconds()); })();   // just after each full second
} else {
  reload();
  // contributions: every 30 minutes, or the next minute after an error
  if (contributions) setInterval(() => { if (Date.now() - loadedAt > 30 * 60e3) reload(); }, 60e3);
  else setInterval(reload, kind === 'battery' ? 5e3 : 10e3);
}
