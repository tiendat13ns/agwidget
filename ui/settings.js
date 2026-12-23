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
  i.nextElementSibling.value = text;
}
// the value can also be typed: Enter or leaving the field moves the slider there, Escape keeps the old value
all('.num').forEach(n => {
  const slider = n.previousElementSibling;
  let old = '';
  const set = v => {
    if (Number.isNaN(v)) { n.value = old; return; }
    slider.value = v;             // the slider keeps it between its limits
    slider.dispatchEvent(new Event('change'));
    old = n.value;
  };
  n.addEventListener('focus', () => { old = n.value; n.title = `${slider.min} to ${slider.max}`; n.select(); });
  n.addEventListener('mouseup', e => { if (n.value === old && n.selectionStart === n.selectionEnd) n.select(); });
  n.addEventListener('change', () => set(parseInt(n.value, 10)));
  n.addEventListener('keydown', e => {
    if (e.key === 'Enter') n.blur();
    else if (e.key === 'Escape') { n.value = old; n.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); set((parseInt(n.value, 10) || 0) + (e.key === 'ArrowUp' ? 1 : -1)); }
  });
});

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
function showGallery() {
  $('gallery').replaceChildren(...S.kinds.map(k => {
    const li = document.createElement('li'), have = !k.many && S.widgets.includes(k.name);
    li.innerHTML = `<div class="shelf" aria-hidden="true"><div class="card"></div></div><h2>${k.title}</h2><small>${ABOUT[k.name]}</small>
      <button type="button" aria-label="${have ? `${k.title} is added` : `Add ${k.title}`}" ${have ? 'disabled' : ''}>${have ? 'Added' : 'Add'}</button>`;
    sample(li.querySelector('.card'), k, look);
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
const findCity = () => findCities($('city').value.trim(), t => { $('cityStatus').textContent = t; }, $('cities'), setOptions);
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
  const now = await claudeStatus(states.claude);
  if (!busy) claudeSays(...now);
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
  if (error) claudeSays(claudeError(error), 'bad', '', button);
});
setInterval(() => { if (page === 'claude' && !busy && !$('claudeStatus').classList.contains('bad')) loadData('claude'); }, 5e3);

// ---------- Accounts: names are saved when you leave the field, the token after GitLab accepts it ----------
function say(text, tone = '') { $('status').textContent = text; $('status').className = `status ${tone}`; }
function showStatus() {
  if (page !== id || form.hidden) return;
  say(...accountStatus(states[id]));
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

// ---------- Updates: a notice at the foot of the sidebar; nothing is downloaded before the user asks ----------
let update = { state: 'idle' };
function showUpdate(u) {
  const was = update.state, { state, version, percent, error } = update = u, box = $('update');
  const [title, line, button] = {
    available: [`Version ${version} is here`, '', 'Update now'],
    downloading: ['Downloading…', `${percent}%`],
    installing: ['Installing…', 'Your widgets will be back in a moment.'],
    failed: ['Update failed', { offline: 'No connection', damaged: 'The download was damaged.' }[error] || error, 'Try again'],
    updated: [`Updated to ${version}`]
  }[state] || [];
  box.hidden = !title;
  if (!title) return;
  $('updateTitle').textContent = title;
  $('updateLine').textContent = line || ''; $('updateLine').hidden = !line;
  $('updateBar').hidden = state !== 'downloading'; $('updateBar').value = percent || 0;
  $('updateGo').textContent = button || ''; $('updateGo').hidden = !button;
  $('updateNews').hidden = state !== 'available' && state !== 'updated';
  $('updateLater').hidden = state === 'downloading' || state === 'installing';
  if (was === 'idle') box.animate([{ opacity: 0, translate: still.matches ? '0' : '0 10px' }, {}], { duration: 400, easing: getComputedStyle(document.documentElement).getPropertyValue('--spring') });
}
$('updateGo').addEventListener('click', () => { showUpdate({ ...update, state: 'downloading', percent: 0 }); invoke('update_install'); });
$('updateNews').addEventListener('click', () => invoke('open_release'));
$('updateLater').addEventListener('click', () => invoke('update_later'));
$('updateCheck').addEventListener('click', async e => {
  const say = t => { $('updateText').textContent = t; };
  e.target.disabled = true; say('Checking…');
  try { say(await invoke('update_check') ? 'There is a new version.' : 'You have the latest version.'); }
  catch (e) { say({ source: 'This copy was built from source, so it does not update itself.', offline: 'No connection' }[e] || `Could not check (${e})`); }
  e.target.disabled = false;
});
listen('update', e => showUpdate(e.payload));

// ---------- Start ----------
async function refresh() {
  S = await invoke('get_settings');
  showList();
  for (const k in S.accounts) form.elements[k].value = S.accounts[k];
  $('locked').checked = S.locked; $('autostart').checked = S.autostart;
  $('version').textContent = `agwidget ${S.version}`;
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
  for (const b of all('.scroll > .item')) b.innerHTML = `${icon(b.dataset.page)}<span>${b.textContent}</span>`;
  open(window.__PAGE);
  drawPicture().then(() => { if (page === 'add') showGallery(); });
  invoke('update_state').then(showUpdate);
  try {
    const blob = await showWallpaper();
    const full = await createImageBitmap(blob), k = Math.min(1, 1440 / full.width);
    wall = await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'medium' });
    full.close();
    sidebar();
    if (!$('stage').hidden) preview();
  } catch { /* keep the plain background */ }
})();
