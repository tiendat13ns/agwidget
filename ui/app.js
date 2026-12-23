// One desktop widget window. The window label says which widget it is.
const { invoke } = window.__TAURI__.core;
const win = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
const id = win.label, kind = Widgets.kindOf(id);
const card = document.getElementById('w');
const remote = Widgets.REMOTE.includes(kind);

let look = Look.DEFAULTS, options = Widgets.optionsOf(id), state = {}, triedAt = 0, turn = 0;
const render = () => Widgets.paint(card, id, state, innerWidth, innerHeight, look, options);

function applyLook(l) {
  const was = look.material;
  look = { ...Look.DEFAULTS, ...l };
  if (was !== look.material) { wpId = ''; loadWallpaper(); }
  if (look.material !== 'liquid') wear(look);
  if (kind === 'claude' && state.data) render();   // rings or bars
  drawGlass();
}
// put the look on; liquid glass calls this again with the look adapted to what is behind the widget
function wear(look) {
  Look.apply(look, document.body);
  const color = Look.color(look, id);
  document.body.style.setProperty('--c', color);
  document.body.style.setProperty('--on', Look.on(color));
}
async function reload() {
  turn = Widgets.turn(options);
  state = await Widgets.load(id, options);
  triedAt = Date.now();
  render();
}

// ---------- Frosted glass: redraw the part of the wallpaper behind the widget ----------
const glass = document.getElementById('glass');
let wp = null, small = null, wpId = '', dark;

async function loadWallpaper() {
  try {
    const next = await invoke('wallpaper'), id = `${next.path}|${next.modified}|${next.screen}|${next.fit}`;
    if (id === wpId) return;
    const blob = new Blob([await invoke('wallpaper_image')]);
    const full = await createImageBitmap(blob);
    // keep a small copy: it gets blurred anyway, and this saves RAM. Liquid glass is clearer, so it needs more.
    const k = Math.min(1, (look.material === 'liquid' ? 1440 : 640) / full.width);
    const copy = new OffscreenCanvas(Math.round(full.width * k), Math.round(full.height * k)), g = copy.getContext('2d');
    g.imageSmoothingQuality = 'medium';
    g.drawImage(full, 0, 0, copy.width, copy.height);
    full.close();
    small = await copy.convertToBlob({ type: 'image/jpeg', quality: .93 });
    letGo(); wp = next; wpId = id;
    drawGlass();
  } catch { /* wallpaper unreadable: the tint layer still shows */ }
}

// The copy as pixels takes 5 MB, and is needed only while something moves. In between, only its file stays in memory.
let pixels = null, rest = 0;
function letGo() { pixels?.then(p => p.close(), () => {}); pixels = null; }
function picture() {
  clearTimeout(rest); rest = setTimeout(letGo, 5e3);
  return pixels ||= createImageBitmap(small);
}

async function drawGlass() {
  // no blur: leave the window clear, so the real desktop shows through
  const liquid = look.material === 'liquid';
  if (!small && liquid) wear({ ...look, opacity: Math.max(look.opacity, 65) });   // nothing to look through yet, or a plain color
  if (!small || (!look.blur && !liquid)) { glass.width = glass.height = 1; return; }
  const bmp = await picture(), pos = await win.outerPosition(), dpr = devicePixelRatio;
  const w = innerWidth, h = innerHeight, [sx, sy, sw, sh] = wp.screen;
  let iw = sw, ih = sh;
  if (wp.fit !== 2) {
    const k = (wp.fit === 3 ? Math.min : Math.max)(sw / bmp.width, sh / bmp.height);
    iw = bmp.width * k; ih = bmp.height * k;
  }
  const behind = g => g.drawImage(bmp, (sx + (sw - iw) / 2 - pos.x) / dpr, (sy + (sh - ih) / 2 - pos.y) / dpr, iw / dpr, ih / dpr);
  if (liquid) {
    const next = Glass.adapt(look, Glass.draw(glass, w, h, look.radius, look.blur, behind), dark);
    dark = next.theme === 'dark';
    return wear(next);
  }
  glass.width = w; glass.height = h;
  const g = glass.getContext('2d');
  g.filter = `blur(${look.blur}px) saturate(1.5)`;
  behind(g);
}

// ---------- Arrive and leave the same way ----------
const still = matchMedia('(prefers-reduced-motion: reduce)');
const away = () => still.matches ? { opacity: 0 } : { opacity: 0, scale: .92, filter: 'blur(8px)' };
document.body.animate([away(), {}], { duration: 500, easing: getComputedStyle(document.documentElement).getPropertyValue('--spring'), fill: 'backwards' });
win.listen('leave', () => document.body.animate([{}, away()], { duration: 160, easing: 'ease-in', fill: 'forwards' }));

// ---------- Mouse: drag to move, double-click to open, right-click for options ----------
let down = null;
const release = () => { down = null; document.body.classList.remove('pressed'); };
addEventListener('mousedown', e => {
  if (e.button !== 0 || e.target.closest('u')) return;
  down = e;
  document.body.classList.add('pressed');
  if (small) picture();          // ready before the first move
});
addEventListener('mouseup', release);
document.documentElement.addEventListener('mouseleave', release);
addEventListener('blur', release);
addEventListener('mousemove', e => {
  if (!down || Math.hypot(e.screenX - down.screenX, e.screenY - down.screenY) <= 4) return;
  const px = v => Math.round(v * devicePixelRatio);
  invoke('start_drag', { x: px(down.clientX), y: px(down.clientY) });
  release();   // Windows moves the window from here on, and the page sees no mouse until it ends
});
addEventListener('dblclick', e => e.target.closest('u') || invoke('open_page', { id }));
addEventListener('click', e => { if (e.target.closest('[data-settings]')) invoke('open_settings', { page: id }); });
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
// payload: the account or the options changed
win.listen('refresh', async e => {
  if (e.payload) { Widgets.forget(id); options = Widgets.optionsOf(id, await invoke('get_options', { id })); }
  reload(); loadWallpaper();
});
win.listen('look', e => applyLook(e.payload));
Look.mq.addEventListener('change', () => applyLook(look));
addEventListener('resize', () => { render(); drawGlass(); });

applyLook(look);
invoke('get_look').then(applyLook);
loadWallpaper();
setInterval(loadWallpaper, 20e3);

(async () => {
  options = Widgets.optionsOf(id, await invoke('get_options', { id }));
  if (remote) state = { data: Widgets.cached(id) };
  if (kind !== 'claude' && kind !== 'battery' && kind !== 'photo') render();
  if (kind === 'clock') {
    (function next() { Widgets.tick(card); setTimeout(next, 1005 - new Date().getMilliseconds()); })();   // just after each full second
    return;
  }
  reload();
  // remote: every 30 minutes, sooner after an error that can pass by itself. Photo: when it is time for the next one. Dates: a new day.
  if (remote) {
    // a wrong name or token stays wrong until it is changed, and that reloads at once
    const minutes = e => !e || /^(user|token|config|http 4)/.test(e) ? 30 : e === 'offline' ? 1 : 5;
    setInterval(() => { if (Date.now() - triedAt > minutes(state.error) * 60e3 - 2e3) reload(); }, 60e3);
    addEventListener('online', () => { if (state.error === 'offline') setTimeout(reload, 3e3); });
  }
  else if (kind === 'photo') setInterval(() => { if (turn !== Widgets.turn(options)) reload(); }, 20e3);
  else if (kind === 'calendar' || kind === 'countdown') setInterval(render, 20e3);
  else setInterval(reload, { battery: 5e3, code: 30e3 }[kind] || 10e3);
})();
