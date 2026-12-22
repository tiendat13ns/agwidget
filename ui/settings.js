const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);
const form = $('accounts'), status = $('status');
const say = (text, bad) => { status.textContent = text; status.classList.toggle('bad', !!bad); };

// paint the filled part of a slider and its value
function fill(i, text) {
  i.style.setProperty('--v', `${(i.value - i.min) / (i.max - i.min) * 100}%`);
  i.nextElementSibling.textContent = text;
}

async function load() {
  const s = await invoke('get_settings');
  document.querySelectorAll('[data-widget]').forEach(c => { c.checked = !s.hidden.includes(c.dataset.widget); });
  for (const k in s.accounts) form.elements[k].value = s.accounts[k];
  form.elements.token.value = '';
  form.elements.token.placeholder = s.has_token ? 'Saved' : '';
  $('tokenHint').textContent = s.has_token
    ? 'Stored in Windows Credential Manager.'
    : 'Optional, counts private projects. Needs only read_user.';
  $('remove').hidden = !s.has_token;
  $('create').hidden = s.has_token;
  $('autostart').checked = s.autostart;
  document.querySelectorAll('[data-size]').forEach(i => { i.value = s.sizes[i.dataset.size]; fill(i, `${Math.round(i.value * 100)}%`); });
}

document.querySelectorAll('[data-widget]').forEach(c => {
  c.addEventListener('change', () => invoke('set_visible', { label: c.dataset.widget, on: c.checked }));
});
$('autostart').addEventListener('change', async e => { e.target.checked = await invoke('set_autostart', { on: e.target.checked }); });
$('refresh').addEventListener('click', () => window.__TAURI__.event.emit('refresh', false));
$('reset').addEventListener('click', async () => { await invoke('reset_layout'); load(); });
document.querySelectorAll('[data-size]').forEach(i => {
  const send = done => { fill(i, `${Math.round(i.value * 100)}%`); invoke('set_size', { label: i.dataset.size, scale: +i.value, done }); };
  i.addEventListener('input', () => send(false));
  i.addEventListener('change', () => send(true));
});
$('create').addEventListener('click', () => {
  const url = form.elements.gitlab_url.value.trim();
  if (!url.startsWith('https://')) return say('Add the GitLab address first.', true);
  invoke('open_token_page', { url });
});
$('remove').addEventListener('click', async () => { await invoke('remove_token'); await load(); say('Token removed.'); });

form.addEventListener('submit', async e => {
  e.preventDefault();
  const { token, ...accounts } = Object.fromEntries(new FormData(form));
  const btn = form.querySelector('.main');
  btn.disabled = true; say(token ? 'Checking the token…' : 'Saving…');
  try { await invoke('save_accounts', { accounts, token }); await load(); say('Saved.'); }
  catch (err) { say(String(err), true); }
  btn.disabled = false;
});
addEventListener('contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
load();

// ---------- Tabs ----------
const tabs = [...document.querySelectorAll('[role=tab]')];
function openTab(tab) {
  for (const t of tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => openTab(t));
  t.addEventListener('keydown', e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) { const n = tabs[(i + step + tabs.length) % tabs.length]; openTab(n); n.focus(); }
  });
});

// ---------- Appearance: every change shows at once on the desktop, and is saved when the control is released ----------
const KINDS = ['claude', 'github', 'gitlab', 'clock', 'battery'];
const PALETTES = {
  Default: [],
  Purple: ['#a45cff', '#c07bff', '#f95df6', '#f95df6', '#a45cff'],
  Ocean: ['#0ea5c6', '#2f8bf0', '#23c4a4', '#2f8bf0', '#23c4a4'],
  Sunset: ['#f2643d', '#f59a23', '#ec4c86', '#f2643d', '#f59a23'],
  Forest: ['#8bab3f', '#2f9e63', '#1c8f8a', '#8bab3f', '#2f9e63'],
  Mono: Array(5).fill('#8f8c97')
};
const mock = $('mock');
let look = Look.DEFAULTS;

for (const box of document.querySelectorAll('.cells')) {
  for (let i = 0; i < 30; i++) {
    const level = [0, 35, 0, 58, 100, 0, 80][(i * 5 + (i >> 2)) % 7], cell = document.createElement('i');
    if (level) cell.style.background = `color-mix(in srgb, var(--c-${box.dataset.c}) ${level}%, transparent)`;
    box.append(cell);
  }
}
for (const [name, colors] of Object.entries(PALETTES)) {
  const b = document.createElement('button'), dots = document.createElement('span');
  b.type = 'button'; b.dataset.palette = name; dots.className = 'dots';
  KINDS.slice(0, 3).forEach((k, i) => { const d = document.createElement('i'); d.style.background = colors[i] || Look.color(Look.DEFAULTS, k); dots.append(d); });
  b.append(dots, name);
  b.addEventListener('click', () => change({ colors: Object.fromEntries(colors.map((c, i) => [KINDS[i], c])) }, true));
  $('palettes').append(b);
}

function showLook() {
  Look.apply(look, mock);
  for (const k of KINDS) mock.style.setProperty(`--c-${k}`, Look.color(look, k));
  document.querySelectorAll('[data-color]').forEach(i => { i.value = Look.color(look, i.dataset.color); });
  document.querySelectorAll('[name=theme]').forEach(r => { r.checked = !look.tint && r.value === look.theme; });
  $('tint').value = Look.background(look); $('tintAuto').hidden = !look.tint;
  document.querySelectorAll('[data-look]').forEach(i => {
    const k = i.dataset.look; i.value = look[k];
    fill(i, k === 'opacity' ? `${look.opacity}%` : look[k]);
  });
  document.querySelectorAll('[data-palette]').forEach(b => {
    b.setAttribute('aria-pressed', KINDS.every((k, i) => look.colors[k] === PALETTES[b.dataset.palette][i]));
  });
}
function change(part, done) {
  look = { ...look, ...part };
  showLook();
  window.__TAURI__.event.emit('look', look);
  if (done) invoke('set_look', { look });
}
const live = (el, read) => {
  el.addEventListener('input', () => change(read(), false));
  el.addEventListener('change', () => change(read(), true));
};
document.querySelectorAll('[data-look]').forEach(i => live(i, () => ({ [i.dataset.look]: +i.value })));
document.querySelectorAll('[data-color]').forEach(i => live(i, () => ({ colors: { ...look.colors, [i.dataset.color]: i.value } })));
live($('tint'), () => ({ tint: $('tint').value }));
$('tintAuto').addEventListener('click', () => change({ tint: '' }, true));
document.querySelectorAll('[name=theme]').forEach(r => r.addEventListener('change', () => change({ theme: r.value, tint: '' }, true)));
$('lookReset').addEventListener('click', () => change({ ...Look.DEFAULTS, colors: {} }, true));
Look.mq.addEventListener('change', showLook);

invoke('get_look').then(l => { look = l; showLook(); });
invoke('wallpaper_image').then(b => { $('stage').style.backgroundImage = `url(${URL.createObjectURL(new Blob([b]))})`; }, () => {});
