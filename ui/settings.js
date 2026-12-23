const { invoke } = window.__TAURI__.core;
const { emit, listen } = window.__TAURI__.event;
const $ = id => document.getElementById(id);
const all = q => document.querySelectorAll(q);
const card = $('card'), form = $('account');

let S;                          // what get_settings returned
let look = Look.DEFAULTS;
let page = '', kind = 'claude'; // the open page, and the widget in the preview
const states = {};              // data per widget, for the preview

// run live(value) while a control moves, and again with done = true when it is released
const live = (el, run) => { el.addEventListener('input', () => run(false)); el.addEventListener('change', () => run(true)); };
// paint the filled part of a slider and its value
function fill(i, text) {
  i.style.setProperty('--v', `${(i.value - i.min) / (i.max - i.min) * 100}%`);
  i.nextElementSibling.textContent = text;
}

// ---------- Preview: the real widget code at the real size, shrunk only when it does not fit ----------
function preview() {
  const [w, h] = S.sizes[kind], stage = $('stage');
  Look.apply(look, card);
  card.style.setProperty('--c', Look.color(look, kind));
  card.style.width = `${w}px`; card.style.height = `${h}px`;
  card.style.zoom = Math.min(1, (stage.clientWidth - 32) / w, (stage.clientHeight - 28) / h);
  Widgets.paint(card, kind, states[kind] || { data: Widgets.cached(kind) }, w, h, look);
}
async function loadData(k) {
  states[k] = await Widgets.load(k);
  if (k === kind) { preview(); showStatus(); }
}
setInterval(() => Widgets.tick(card), 1000);

// ---------- Pages ----------
function open(next) {
  page = [...Object.keys(Widgets.TITLES), 'style', 'general'].includes(next) ? next : page || 'claude';
  const widget = page in Widgets.TITLES;
  if (widget) kind = page;
  $('p-widget').hidden = !widget; $('p-style').hidden = page !== 'style'; $('p-general').hidden = page !== 'general';
  $('stage').hidden = page === 'general';
  all('.item').forEach(b => b.setAttribute('aria-current', b.dataset.page === page));
  if (widget) {
    say('');
    form.hidden = kind !== 'github' && kind !== 'gitlab';
    all('[data-for]').forEach(e => { e.hidden = e.dataset.for !== kind; });
    $('claudeStyle').hidden = kind !== 'claude';
    showSize();
    showToken();
  }
  if (widget || (page === 'style' && !states[kind])) loadData(kind);
  showLook();
}

const RINGS_MIN = 150;          // the lowest height where rings stay readable; bars can go lower
function showSize() {
  const k = S.kinds.find(k => k.label === kind);
  ['width', 'height'].forEach((side, i) => {
    const el = $(side);
    [el.min, el.max] = k[side];
    if (side === 'height' && kind === 'claude' && look.claude_style === 'rings') el.min = RINGS_MIN;
    el.value = S.sizes[kind][i];
    fill(el, el.value);
  });
}
for (const side of ['width', 'height']) live($(side), done => {
  const [width, height] = S.sizes[kind] = [+$('width').value, +$('height').value];
  fill($(side), $(side).value);
  preview();
  invoke('set_size', { label: kind, width, height, done });
});
live($('color'), done => change({ colors: { ...look.colors, [kind]: $('color').value } }, done));
$('resetOne').addEventListener('click', () => {
  const [width, height] = S.sizes[kind] = [...S.kinds.find(k => k.label === kind).size], { [kind]: _, ...colors } = look.colors;
  invoke('set_size', { label: kind, width, height, done: true });
  change(kind === 'claude' ? { colors, claude_style: 'rings' } : { colors }, true);
  showSize();
});
all('[name=claude_style]').forEach(r => r.addEventListener('change', () => {
  const [width, height] = S.sizes.claude;
  if (r.value === 'rings' && height < RINGS_MIN) {
    S.sizes.claude = [width, RINGS_MIN];
    invoke('set_size', { label: 'claude', width, height: RINGS_MIN, done: true });
  }
  change({ claude_style: r.value }, true);
  showSize();
}));

// ---------- Accounts: names are saved when you leave the field, the token after GitLab accepts it ----------
function say(text, tone = '') { $('status').textContent = text; $('status').className = tone; }
function showStatus() {
  if (page !== kind || form.hidden) return;
  const { data, error } = states[kind] || {};
  const problem = { config: '', user: 'User not found', token: 'Token rejected', offline: 'No connection' }[error];
  if (error) return say(problem ?? `Could not load (${error})`, 'bad');
  if (!Object.keys(data.days).length) return say('Connected, but no public activity');
  say('Connected', 'good');
}
function showToken() {
  form.elements.token.value = '';
  form.elements.token.placeholder = S.has_token ? 'Saved' : 'Optional';
  $('tokenHint').textContent = S.has_token ? 'Kept in Windows Credential Manager.' : 'Counts private projects. Needs only read_user.';
  $('create').hidden = S.has_token; $('remove').hidden = !S.has_token;
  $('saveToken').disabled = true;
}
async function saveAccount(token = '') {
  const accounts = { ...S.accounts };
  for (const k in accounts) accounts[k] = form.elements[k].value.trim();
  if (!token && Object.keys(accounts).every(k => accounts[k] === S.accounts[k])) return;
  say(token ? 'Checking the token…' : 'Saving…');
  try {
    await invoke('save_accounts', { accounts, token });
    Widgets.forget(kind); delete states[kind];
    await refresh();
    if (page in Widgets.TITLES) showToken();
    await loadData(kind);
  } catch (e) { say(String(e), 'bad'); }
}
for (const name of ['github_user', 'gitlab_url', 'gitlab_user']) form.elements[name].addEventListener('change', () => saveAccount());
form.elements.token.addEventListener('input', e => { $('saveToken').disabled = !e.target.value.trim(); });
form.addEventListener('submit', e => { e.preventDefault(); saveAccount(form.elements.token.value.trim()); });
$('create').addEventListener('click', () => {
  const url = form.elements.gitlab_url.value.trim();
  if (!url.startsWith('https://')) return say('Add the address first', 'bad');
  invoke('open_token_page', { url });
});
$('remove').addEventListener('click', async () => {
  await invoke('remove_token');
  Widgets.forget('gitlab'); delete states.gitlab;
  await refresh(); showToken(); loadData('gitlab');
});

// ---------- Style: every change shows at once on the desktop, and is saved when the control is released ----------
const KINDS = Object.keys(Widgets.TITLES);
const PALETTES = {
  Default: [],
  Purple: ['#a45cff', '#c07bff', '#f95df6', '#f95df6', '#a45cff'],
  Ocean: ['#0ea5c6', '#2f8bf0', '#23c4a4', '#2f8bf0', '#23c4a4'],
  Sunset: ['#f2643d', '#f59a23', '#ec4c86', '#f2643d', '#f59a23'],
  Forest: ['#8bab3f', '#2f9e63', '#1c8f8a', '#8bab3f', '#2f9e63'],
  Mono: Array(5).fill('#8f8c97')
};
for (const [name, colors] of Object.entries(PALETTES)) {
  const b = document.createElement('button'), dots = document.createElement('span');
  b.type = 'button'; b.dataset.palette = name; dots.className = 'dots';
  KINDS.slice(0, 3).forEach((k, i) => { const d = document.createElement('i'); d.style.background = colors[i] || Look.color(Look.DEFAULTS, k); dots.append(d); });
  b.append(dots, name);
  b.addEventListener('click', () => change({ colors: Object.fromEntries(colors.map((c, i) => [KINDS[i], c])) }, true));
  $('palettes').append(b);
}
function showLook() {
  $('color').value = Look.color(look, kind);
  all('[name=theme]').forEach(r => { r.checked = !look.tint && r.value === look.theme; });
  all('[name=claude_style]').forEach(r => { r.checked = r.value === look.claude_style; });
  $('tint').value = Look.background(look); $('tintAuto').hidden = !look.tint;
  all('[data-look]').forEach(i => { i.value = look[i.dataset.look]; fill(i, i.dataset.look === 'opacity' ? `${i.value}%` : i.value); });
  all('[data-palette]').forEach(b => b.setAttribute('aria-pressed', KINDS.every((k, i) => look.colors[k] === PALETTES[b.dataset.palette][i])));
  if (page !== 'general') preview();
}
function change(part, done) {
  look = { ...look, ...part };
  showLook();
  emit('look', look);
  if (done) invoke('set_look', { look });
}
all('[data-look]').forEach(i => live(i, done => change({ [i.dataset.look]: +i.value }, done)));
live($('tint'), done => change({ tint: $('tint').value }, done));
$('tintAuto').addEventListener('click', () => change({ tint: '' }, true));
all('[name=theme]').forEach(r => r.addEventListener('change', () => change({ theme: r.value, tint: '' }, true)));
$('lookReset').addEventListener('click', () => change({ ...Look.DEFAULTS, colors: {}, claude_style: look.claude_style }, true));
Look.mq.addEventListener('change', showLook);

// ---------- General ----------
$('locked').addEventListener('change', e => invoke('set_locked', { on: e.target.checked }));
$('autostart').addEventListener('change', async e => { e.target.checked = await invoke('set_autostart', { on: e.target.checked }); });
$('refresh').addEventListener('click', () => emit('refresh', false));
$('resetAll').addEventListener('click', () => invoke('reset_layout'));

// ---------- Start ----------
async function refresh() {
  S = await invoke('get_settings');
  all('[data-widget]').forEach(c => { c.checked = !S.hidden.includes(c.dataset.widget); });
  for (const k in S.accounts) form.elements[k].value = S.accounts[k];
  $('locked').checked = S.locked; $('autostart').checked = S.autostart;
  $('version').textContent = `Version ${S.version}`;
}
for (const [k, title] of Object.entries(Widgets.TITLES)) {
  const li = document.createElement('li');
  li.innerHTML = `<button type="button" class="item" data-page="${k}">${title}</button><input type="checkbox" role="switch" data-widget="${k}" aria-label="Show ${title}">`;
  li.lastChild.addEventListener('change', e => invoke('set_visible', { label: k, on: e.target.checked }));
  $('list').append(li);
}
all('.item').forEach(b => b.addEventListener('click', () => open(b.dataset.page)));
addEventListener('contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
listen('page', e => open(e.payload));
// changed from a widget's right-click menu, or by a layout reset
listen('changed', async () => { await refresh(); if (page in Widgets.TITLES) showSize(); if (page !== 'general') preview(); });

(async () => {
  [look] = await Promise.all([invoke('get_look'), refresh()]);
  open(window.__PAGE || 'claude');
  try { $('stage').style.backgroundImage = `url(${URL.createObjectURL(new Blob([await invoke('wallpaper_image')]))})`; } catch { /* keep the plain background */ }
})();
