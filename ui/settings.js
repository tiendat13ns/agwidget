const { invoke } = window.__TAURI__.core;
const { emit, listen } = window.__TAURI__.event;
const $ = id => document.getElementById(id);
const all = q => document.querySelectorAll(q);
const card = $('card'), form = $('account'), extra = $('options');
const kindOf = Widgets.kindOf;

let S;                          // what get_settings returned
let look = Look.DEFAULTS;
let page = '', id = '';          // the open page, and the widget in the preview
const states = {};              // data per widget, for the preview
let wall = null;                // a copy of the wallpaper, for the glass
const dark = {};                // what liquid glass last chose for each widget

// run live(value) while a control moves, and again with done = true when it is released
const live = (el, run) => { el.addEventListener('input', () => run(false)); el.addEventListener('change', () => run(true)); };
// paint the filled part of a slider and its value
function fill(i, text) {
  i.style.setProperty('--v', `${(i.value - i.min) / (i.max - i.min) * 100}%`);
  i.nextElementSibling.textContent = text;
}

// ---------- Pictures in the list ----------
const GLYPHS = {
  claude: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l3.500-4.500"/>',
  code: '<path d="M5 7l5 5-5 5M12.500 17H19"/>',
  github: '<path stroke-width="4.200" d="M6 6v.01M12 6v.01M18 6v.01M6 12v.01M12 12v.01M18 12v.01M6 18v.01M12 18v.01"/>',
  gitlab: '<circle cx="7" cy="6" r="2.200"/><circle cx="7" cy="18" r="2.200"/><circle cx="17.500" cy="13" r="2.200"/><path d="M7 8.200v7.600M7 8.200c0 3 3 4.800 8.300 4.800"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.500V12l3 2"/>',
  battery: '<rect x="3.500" y="8" width="14.500" height="8.500" rx="2.500"/><path d="M20.800 11v2.500M7 11.200v2.200M10.500 11.200v2.200"/>',
  photo: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M5 17l4.500-4.500 3.500 3.500 2.500-2.500 4 4"/><path d="M15.500 9.200v.01"/>',
  calendar: '<rect x="4.500" y="5.500" width="15" height="14" rx="3"/><path d="M4.500 10h15M8.500 3.500v3M15.500 3.500v3"/>',
  countdown: '<path d="M7 4h10M7 20h10M8 4c0 5 8 5 8 8s-8 3-8 8M16 4c0 5-8 5-8 8s8 3 8 8"/>',
  weather: '<path d="M7.500 18a4 4 0 0 1-.4-8 5.500 5.500 0 0 1 10.500-.6 4.400 4.400 0 0 1-.6 8.600z"/>',
  add: '<path d="M12 6v12M6 12h12"/>', style: '<path d="M12 4c3.500 4 5.500 6.500 5.500 9.500a5.500 5.500 0 0 1-11 0C6.500 10.500 8.500 8 12 4z"/>',
  general: '<path d="M4 8h8M17 8h3M4 16h3M12 16h8"/><circle cx="14.500" cy="8" r="2.200"/><circle cx="9.500" cy="16" r="2.200"/>'
};
const icon = page => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"${page in GLYPHS && page in Widgets.TITLES ? '' : ' data-app'}>${GLYPHS[page]}</svg>`;

const optionsOf = id => Widgets.optionsOf(id, S.options[id]);
// the name in the list: what it shows, if that says more than the kind
function titleOf(id) {
  const o = optionsOf(id), name = Widgets.TITLES[kindOf(id)], n = id.split('-')[1];
  const own = { photo: o.path?.split('\\').pop(), countdown: o.name, weather: o.city?.split(',')[0] }[kindOf(id)];
  return own || (n > 1 ? `${name} ${n}` : name);
}

// ---------- Preview: the real widget code at the real size, shrunk only when it does not fit ----------
function preview() {
  if (!S.sizes[id]) return;
  const [w, h] = S.sizes[id], stage = $('stage'), zoom = Math.min(1, (stage.clientWidth - 32) / w, (stage.clientHeight - 28) / h);
  let shown = look;
  if (look.material === 'liquid' && wall) {
    const k = Math.max(stage.clientWidth / wall.width, stage.clientHeight / wall.height), [iw, ih] = [wall.width * k, wall.height * k];
    const light = Glass.draw($('lens'), w * zoom, h * zoom, look.radius * zoom, look.blur, g => g.drawImage(wall, (w * zoom - iw) / 2, (h * zoom - ih) / 2, iw, ih));
    shown = Glass.adapt(look, light, dark[id]);
    dark[id] = shown.theme === 'dark';
  }
  $('lens').hidden = shown === look && !(look.material === 'liquid' && wall);
  $('lens').style.borderRadius = `${look.radius * zoom}px`;
  const color = Look.color(shown, id);
  Look.apply(shown, card);
  card.style.setProperty('--c', color); card.style.setProperty('--on', Look.on(color));
  card.style.width = `${w}px`; card.style.height = `${h}px`;
  card.style.zoom = zoom;
  Widgets.paint(card, id, states[id] || { data: Widgets.cached(id) }, w, h, shown, optionsOf(id));
}
// the sidebar is a pane of the same glass over the window's own background
function sidebar() {
  const nav = document.querySelector('nav'), r = nav.getBoundingClientRect(), k = Math.max(innerWidth / wall.width, innerHeight / wall.height);
  const [iw, ih] = [wall.width * k, wall.height * k];
  const [low, high] = Glass.draw($('navGlass'), r.width, r.height, 20, 4, g => g.drawImage(wall, (innerWidth - iw) / 2 - r.x, (innerHeight - ih) / 2 - r.y, iw, ih));
  // as clear as the small gray text allows
  const need = Look.mq.matches ? (high - .3) / (high - .085) : (.8 - low) / (1 - low);
  nav.style.setProperty('--clear', `${Math.round(100 * Math.min(.9, Math.max(.4, need)))}%`);
}
Look.mq.addEventListener('change', () => wall && sidebar());
async function loadData(k) {
  states[k] = await Widgets.load(k, optionsOf(k));
  if (k === id) { preview(); showStatus(); }
  if (k === 'claude') showClaude();
}
setInterval(() => Widgets.tick(card), 1000);
new ResizeObserver(() => { if (S && !$('stage').hidden) preview(); }).observe($('stage'));

// ---------- Pages ----------
const PAGES = ['add', 'style', 'general'];
function open(next) {
  const last = page;
  page = [...S.widgets, ...PAGES].includes(next) ? next : [...S.widgets, ...PAGES].includes(page) ? page : S.widgets[0] || 'add';
  const widget = !PAGES.includes(page);
  if (widget) id = page;
  if (!S.widgets.includes(id)) id = S.widgets[0] || '';
  const kind = kindOf(id);
  $('p-widget').hidden = !widget;
  for (const p of PAGES) $(`p-${p}`).hidden = page !== p;
  $('stage').hidden = page === 'general' || page === 'add' || !id;
  all('.item').forEach(b => b.setAttribute('aria-current', b.dataset.page === page));
  if (widget) {
    say('');
    form.hidden = kind !== 'github' && kind !== 'gitlab';
    all('[data-for]').forEach(e => { e.hidden = e.dataset.for !== kind; });
    extra.hidden = !Object.keys(optionsOf(id)).length;
    all('[data-kind]').forEach(e => { e.hidden = e.dataset.kind !== kind; });
    $('claudeStyle').hidden = $('claude').hidden = kind !== 'claude';
    $('codeHint').hidden = kind !== 'code';
    $('colorRow').hidden = kind === 'photo';
    askRemove(false);
    showSize();
    showToken();
    showOptions();
  }
  $('title').textContent = widget ? titleOf(id) : { add: 'Add widget', style: 'Style', general: 'General' }[page];
  $('acts').hidden = !widget;
  if (page === 'add') showGallery();
  if (last && last !== page) arrive();
  if (id && (widget || (page === 'style' && !states[id]))) loadData(id);
  showLook();
}

// a short cross-fade; the preview also settles into place. A new click simply starts it again from there.
const still = matchMedia('(prefers-reduced-motion: reduce)');
function arrive() {
  document.querySelector('main').scrollTop = 0;
  const spring = getComputedStyle(document.documentElement).getPropertyValue('--spring');
  for (const el of all('main > :not([hidden])')) el.animate([{ opacity: 0 }, {}], { duration: 180, easing: 'ease-out' });
  if (!still.matches) for (const el of [card, $('lens')]) el.animate([{ scale: .94 }, {}], { duration: 500, easing: spring });
}

const RINGS_MIN = 150;          // the lowest height where rings stay readable; bars can go lower
function showSize() {
  const k = S.kinds.find(k => k.name === kindOf(id));
  ['width', 'height'].forEach((side, i) => {
    const el = $(side);
    [el.min, el.max] = k[side];
    if (side === 'height' && id === 'claude' && look.claude_style === 'rings') el.min = RINGS_MIN;
    el.value = S.sizes[id][i];
    fill(el, el.value);
  });
}
for (const side of ['width', 'height']) live($(side), done => {
  const [width, height] = S.sizes[id] = [+$('width').value, +$('height').value];
  fill($(side), $(side).value);
  preview();
  invoke('set_size', { id, width, height, done });
});
live($('color'), done => change({ colors: { ...look.colors, [id]: $('color').value } }, done));
$('resetOne').addEventListener('click', () => {
  const [width, height] = S.sizes[id] = [...S.kinds.find(k => k.name === kindOf(id)).size], { [id]: _, ...colors } = look.colors;
  invoke('set_size', { id, width, height, done: true });
  change(id === 'claude' ? { colors, claude_style: 'rings' } : { colors }, true);
  showSize();
});
all('[name=claude_style]').forEach(r => r.addEventListener('change', () => {
  const [width, height] = S.sizes.claude;
  if (r.value === 'rings' && height < RINGS_MIN) {
    S.sizes.claude = [width, RINGS_MIN];
    invoke('set_size', { id: 'claude', width, height: RINGS_MIN, done: true });
  }
  change({ claude_style: r.value }, true);
  showSize();
}));

// ---------- Add and remove ----------
const ABOUT = {
  claude: 'Your 5-hour and weekly plan usage', code: 'Messages you send each day, today and streak', github: 'Contribution graph, today and streak', gitlab: 'Contribution graph, today and streak',
  clock: 'Analog clock', battery: 'Charge and time left', photo: 'One photo, or a folder that changes over time',
  calendar: 'This month, with lunar dates if you like', countdown: 'Days until an exam, a trip or a birthday', weather: 'Now and the next days, for any city'
};
// example data, so every widget in the gallery shows what it does before it is set up
const picture = { url: '' };
async function drawPicture() {
  const c = new OffscreenCanvas(340, 226), g = c.getContext('2d'), sky = g.createLinearGradient(0, 0, 0, 170);
  [['0', '#5b7fd6'], ['.6', '#f3a7a0'], ['1', '#ffd9a0']].forEach(s => sky.addColorStop(...s));
  g.fillStyle = sky; g.fillRect(0, 0, 340, 226);
  g.fillStyle = '#fff3d6'; g.beginPath(); g.arc(232, 112, 26, 0, 7); g.fill();
  for (const [color, y, k] of [['#8a6fb0', 150, .021], ['#5b4a8c', 175, .03], ['#342c5e', 200, .017]]) {
    g.fillStyle = color; g.beginPath(); g.moveTo(0, 226);
    for (let x = 0; x <= 340; x += 4) g.lineTo(x, y - 24 * Math.sin(x * k + y) - 9 * Math.sin(x * k * 2.7));
    g.lineTo(340, 226); g.fill();
  }
  picture.url = URL.createObjectURL(await c.convertToBlob());
  if (page === 'add') showGallery();
}
const inDays = (n, time = '') => { const d = new Date(Date.now() + n * 864e5), p = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}${time}`; };
function example(name) {
  const graph = seed => ({ at: Date.now(), days: Object.fromEntries(Array.from({ length: 366 }, (_, i) => {
    const r = Math.abs(Math.sin((i + 1) * seed) * 43758.5) % 1, level = r < .45 ? 0 : Math.ceil((r - .45) * 7);
    return [inDays(-i), [i ? level * 2 : 3, i ? level : 2]];
  })) });
  return {
    claude: { data: { updatedAt: new Date(), limits: [{ kind: 'five_hour', percentUsed: 38, resetsAt: new Date(Date.now() + 9e6) }, { kind: 'seven_day', percentUsed: 64, resetsAt: new Date(Date.now() + 2e8) }] } },
    code: { data: graph(41.417) }, github: { data: graph(12.9898) }, gitlab: { data: graph(78.233) }, battery: { data: { percent: 82, plugged: false, charging: false, seconds_left: 17400 } },
    photo: { data: picture.url ? picture : null },
    weather: { data: { at: Date.now(), now: { temp: 24, code: 2, day: 1 }, days: [0, 61, 2, 0, 3, 95].map((code, i) => ({ date: inDays(i), code, max: 27 - i % 3, min: 19 - i % 2 })) } }
  }[name] || {};
}
const EXAMPLE = { countdown: { name: 'Holiday', date: inDays(24), yearly: false }, weather: { city: 'Hanoi' } };
function showGallery() {
  $('gallery').replaceChildren(...S.kinds.map(k => {
    const li = document.createElement('li'), have = !k.many && S.widgets.includes(k.name), [w, h] = k.size;
    li.innerHTML = `<div class="shelf" aria-hidden="true"><div class="card"></div></div><h2>${k.title}</h2><small>${ABOUT[k.name]}</small>
      <button type="button" aria-label="${have ? `${k.title} is added` : `Add ${k.title}`}" ${have ? 'disabled' : ''}>${have ? 'Added' : 'Add'}</button>`;
    const el = li.querySelector('.card'), color = Look.color(look, k.name), zoom = Math.min(150 / w, 84 / h);
    Look.apply({ ...look, material: 'frosted', opacity: Math.max(look.opacity, 60), radius: Math.min(look.radius, 24) }, el);
    el.style.setProperty('--c', color); el.style.setProperty('--on', Look.on(color));
    Object.assign(el.style, { width: `${w}px`, height: `${h}px`, zoom });
    Widgets.paint(el, k.name, example(k.name), w, h, look, Widgets.optionsOf(k.name, EXAMPLE[k.name]));
    li.lastElementChild.addEventListener('click', async e => {
      e.target.disabled = true;
      try {
        const added = await invoke('add_widget', { name: k.name });
        await refresh();
        open(added);
      } catch { e.target.disabled = false; }
    });
    return li;
  }));
}
// asks once more in place, because the options are lost
let sure = 0;
function askRemove(ask) {
  clearTimeout(sure);
  $('removeOne').textContent = ask ? 'Click again to remove' : 'Remove widget';
  $('removeOne').classList.toggle('sure', ask);
  sure = ask ? setTimeout(askRemove, 4e3, false) : 0;
}
$('removeOne').addEventListener('click', async () => {
  if (!sure) return askRemove(true);
  const gone = id, { [gone]: _, ...colors } = look.colors;
  await invoke('remove_widget', { id: gone });
  Widgets.forget(gone); delete states[gone];
  if (gone.includes('-')) change({ colors }, true);
  await refresh();
  open(S.widgets[0]);
});

// ---------- Options of one widget: saved and shown at once ----------
function showOptions() {
  const o = optionsOf(id), kind = kindOf(id);
  for (const el of extra.querySelectorAll(`[data-kind="${kind}"] [name]`)) {
    if (el.type === 'checkbox') el.checked = o[el.name]; else el.value = o[el.name];
  }
  if (kind === 'photo') {
    $('photoPath').textContent = $('photoPath').title = o.path || 'Nothing chosen yet';
    $('everyRow').hidden = !o.folder;
  }
  if (kind === 'weather') { $('city').value = o.city; $('cities').replaceChildren(); $('cityStatus').textContent = ''; }
}
async function setOptions(part) {
  const changed = id;
  S.options[changed] = { ...S.options[changed], ...part };
  if ('lat' in part) { Widgets.forget(changed); delete states[changed]; }
  await invoke('set_options', { id: changed, options: S.options[changed] });
  showList();
  if (changed !== id) return;
  $('title').textContent = titleOf(id);
  showOptions();
  loadData(changed);
}
extra.addEventListener('submit', e => e.preventDefault());
extra.addEventListener('change', ({ target: t }) => {
  if (!t.name || (t.name === 'date' && !t.value)) return;
  setOptions({ [t.name]: t.type === 'checkbox' ? t.checked : t.name === 'minutes' ? +t.value : t.value.trim() });
});
for (const [button, folder] of [['pickFile', false], ['pickFolder', true]]) $(button).addEventListener('click', async () => {
  const path = await invoke('pick_photo', { folder });
  if (path) setOptions({ path, folder });
});
async function findCity() {
  const name = $('city').value.trim(), say = t => { $('cityStatus').textContent = t; };
  if (name.length < 2) return say('Type a city name');
  say('Searching…'); $('cities').replaceChildren();
  try {
    const found = JSON.parse(await invoke('find_city', { name })).results || [];
    say(found.length ? 'Choose one' : 'No city with that name');
    $('cities').replaceChildren(...found.map(f => {
      const b = document.createElement('button'), city = [f.name, f.admin1, f.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ');
      b.type = 'button'; b.textContent = city;
      b.addEventListener('click', () => setOptions({ city, lat: f.latitude, lon: f.longitude }));
      return b;
    }));
  } catch (e) { say(e === 'offline' ? 'No connection' : `Could not search (${e})`); }
}
$('findCity').addEventListener('click', findCity);
$('city').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); findCity(); } });

// ---------- Claude Code: a small plugin of ours hands over the plan usage ----------
let busy = false;
const claudeSays = (text, tone, line, button) => {
  $('claudeStatus').textContent = text; $('claudeStatus').className = `status ${tone}`;
  if (line) $('claudeText').textContent = line;
  $('claudeButton').hidden = !button; $('claudeButton').disabled = busy;
  $('claudeButton').textContent = button; $('claudeButton').classList.toggle('main', button === 'Connect');
};
async function showClaude() {
  if (page !== 'claude' || busy) return;
  const [on, found] = await invoke('claude_state'), { data } = states.claude || {};
  if (busy) return;
  const fresh = data && Date.now() - new Date(data.updatedAt) < 8 * 864e5;
  if (on && fresh) return claudeSays('Connected', 'good', 'Updates while you use Claude Code.', 'Disconnect');
  if (on) return claudeSays('Waiting for the first numbers', '', 'Send a message in a new Claude Code session. Needs a plan with usage limits, such as Pro or Max.', 'Disconnect');
  if (fresh) return claudeSays('Connected', 'good', 'Another plugin on this PC already shares your plan usage.', '');
  if (!found) return claudeSays('Claude Code not found', 'bad', 'Install Claude Code on this PC, then check again.', 'Check again');
  claudeSays('', '', 'Adds a small plugin to Claude Code that saves your plan usage on this PC. It does not read your chats or your login.', 'Connect');
}
$('claudeButton').addEventListener('click', async () => {
  const button = $('claudeButton').textContent;
  if (button === 'Check again') return showClaude();
  const on = button === 'Connect';
  busy = true;
  claudeSays(on ? 'Connecting…' : 'Disconnecting…', '', '', button);
  let error = '';
  try { await invoke('claude_connect', { on }); } catch (e) { error = String(e); }
  busy = false;
  await loadData('claude');
  await showClaude();
  if (error) claudeSays({ missing: 'Claude Code not found', old: 'Update Claude Code first' }[error] || error, 'bad', '', button);
});
setInterval(() => { if (page === 'claude' && !busy && !$('claudeStatus').classList.contains('bad')) loadData('claude'); }, 5e3);

// ---------- Accounts: names are saved when you leave the field, the token after GitLab accepts it ----------
function say(text, tone = '') { $('status').textContent = text; $('status').className = `status ${tone}`; }
function showStatus() {
  if (page !== id || form.hidden) return;
  const { data, error } = states[id] || {};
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
    Widgets.forget(id); delete states[id];
    await refresh();
    showToken();
    await loadData(id);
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
// five colors, and which of them each kind of widget takes
const PALETTES = {
  Default: null,
  Purple: ['#a45cff', '#c07bff', '#f95df6', '#f95df6', '#a45cff'],
  Ocean: ['#0ea5c6', '#2f8bf0', '#23c4a4', '#2f8bf0', '#23c4a4'],
  Sunset: ['#f2643d', '#f59a23', '#ec4c86', '#f2643d', '#f59a23'],
  Forest: ['#8bab3f', '#2f9e63', '#1c8f8a', '#8bab3f', '#2f9e63'],
  Mono: Array(5).fill('#8f8c97')
};
const SLOT = { claude: 0, code: 0, github: 1, gitlab: 2, clock: 3, battery: 4, photo: 0, calendar: 0, countdown: 2, weather: 1 };
const palette = name => PALETTES[name] ? Object.fromEntries(KINDS.map(k => [k, PALETTES[name][SLOT[k]]])) : {};
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]);
for (const name in PALETTES) {
  const b = document.createElement('button'), dots = document.createElement('span');
  b.type = 'button'; b.dataset.palette = name; dots.className = 'dots';
  ['claude', 'github', 'gitlab'].forEach(k => { const d = document.createElement('i'); d.style.background = palette(name)[k] || Look.color(Look.DEFAULTS, k); dots.append(d); });
  b.append(dots, name);
  b.addEventListener('click', () => change({ colors: palette(name) }, true));
  $('palettes').append(b);
}
function showLook() {
  if (id) $('color').value = Look.color(look, id);
  all('[name=theme]').forEach(r => { r.checked = !look.tint && r.value === look.theme; });
  all('[name=claude_style]').forEach(r => { r.checked = r.value === look.claude_style; });
  all('[name=material]').forEach(r => { r.checked = r.value === look.material; });
  $('tint').value = Look.background(look); $('tintAuto').hidden = !look.tint;
  all('[data-look]').forEach(i => { i.value = look[i.dataset.look]; fill(i, i.dataset.look === 'opacity' ? `${i.value}%` : i.value); });
  all('[data-palette]').forEach(b => b.setAttribute('aria-pressed', same(look.colors, palette(b.dataset.palette))));
  if (id && !$('stage').hidden) preview();
  all('#list .icon').forEach(e => e.style.setProperty('--c', Look.color(look, e.parentNode.dataset.page)));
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
// each material starts from values that suit it
const MATERIALS = { frosted: { opacity: 68, blur: 18, radius: 22 }, liquid: { opacity: 16, blur: 2, radius: 28 } };
all('[name=material]').forEach(r => r.addEventListener('change', () => change({ material: r.value, ...MATERIALS[r.value] }, true)));
$('lookReset').addEventListener('click', () => change({ ...Look.DEFAULTS, ...MATERIALS[look.material], material: look.material, colors: {}, claude_style: look.claude_style }, true));
Look.mq.addEventListener('change', showLook);

// ---------- General ----------
$('locked').addEventListener('change', e => invoke('set_locked', { on: e.target.checked }));
$('autostart').addEventListener('change', async e => { e.target.checked = await invoke('set_autostart', { on: e.target.checked }); });
$('refresh').addEventListener('click', () => emit('refresh', false));
$('resetAll').addEventListener('click', () => invoke('reset_layout'));

// ---------- Start ----------
async function refresh() {
  S = await invoke('get_settings');
  showList();
  for (const k in S.accounts) form.elements[k].value = S.accounts[k];
  $('locked').checked = S.locked; $('autostart').checked = S.autostart;
  $('version').textContent = `Version ${S.version}`;
}
function showList() {
  const list = $('list');
  if (list.dataset.ids !== S.widgets.join()) {
    list.dataset.ids = S.widgets.join();
    list.replaceChildren(...S.widgets.map(w => {
      const li = document.createElement('li');
      li.innerHTML = `<button type="button" class="item" data-page="${w}">${icon(kindOf(w))}<span></span></button><input type="checkbox" role="switch" data-widget="${w}">`;
      li.lastChild.addEventListener('change', e => invoke('set_visible', { id: w, on: e.target.checked }));
      return li;
    }));
    all('nav .item').forEach(b => { b.onclick = () => open(b.dataset.page); b.setAttribute('aria-current', b.dataset.page === page); });
  }
  for (const li of list.children) {
    const w = li.lastChild.dataset.widget, title = titleOf(w);
    li.querySelector('span').textContent = li.firstChild.title = title;
    li.querySelector('svg').style.setProperty('--c', Look.color(look, w));
    li.lastChild.checked = !S.hidden.includes(w); li.lastChild.setAttribute('aria-label', `Show ${title}`);
  }
}
addEventListener('contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
listen('page', e => open(e.payload));
// changed from a widget's right-click menu, or by a layout reset
listen('changed', async () => {
  await refresh();
  if (page !== 'add' && !S.widgets.includes(page) && !PAGES.includes(page)) return open();
  if (page === id) showSize();
  if (page === 'add') showGallery(); else if (page !== 'general') preview();
});

(async () => {
  [look] = await Promise.all([invoke('get_look'), refresh()]);
  for (const b of all('nav > div > .item')) b.innerHTML = `${icon(b.dataset.page)}<span>${b.textContent}</span>`;
  open(window.__PAGE);
  drawPicture();
  try {
    const blob = new Blob([await invoke('wallpaper_image')]);
    document.body.style.setProperty('--wall', `url(${URL.createObjectURL(blob)})`);
    const full = await createImageBitmap(blob), k = Math.min(1, 1440 / full.width);
    wall = await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'medium' });
    full.close();
    sidebar();
    if (!$('stage').hidden) preview();
  } catch { /* keep the plain background */ }
})();
