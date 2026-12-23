// The first start: choose widgets, then fill in only what those widgets need. Nothing is on the desktop before the end.
const chosen = new Set();
const opts = {};                // options of the chosen widgets, by kind
let kinds = [], accounts = {};
let saving = Promise.resolve(); // the last account being saved

// ---------- Choose ----------
function showKinds() {
  $('kinds').replaceChildren(...kinds.map(k => {
    const li = document.createElement('li');
    li.innerHTML = `<label class="pick"><input type="checkbox" value="${k.name}"><div class="shelf" aria-hidden="true"><div class="card"></div></div><b>${k.title}</b><small>${ABOUT[k.name]}</small></label>`;
    const box = li.querySelector('input');
    box.checked = chosen.has(k.name);
    box.addEventListener('change', () => { chosen[box.checked ? 'add' : 'delete'](k.name); count(); });
    sample(li.querySelector('.card'), k, Look.DEFAULTS, 126, 94);
    return li;
  }));
}
function count() {
  const n = chosen.size;
  $('count').textContent = n ? `${n} ${n > 1 ? 'widgets' : 'widget'} chosen` : 'Choose at least one';
  $('next').disabled = !n;
}

// the steps are side by side: forward comes from the right, back from the left
const still = matchMedia('(prefers-reduced-motion: reduce)');
function go(forward) {
  $('choose').hidden = forward; $('setup').hidden = !forward;
  const el = $(forward ? 'setup' : 'choose'), x = still.matches ? 0 : forward ? 36 : -36;
  el.animate([{ opacity: 0, translate: `${x}px` }, {}], { duration: 500, easing: getComputedStyle(document.documentElement).getPropertyValue('--spring') });
}
$('next').addEventListener('click', () => {
  const sections = [...all('[data-for]')];
  for (const s of sections) s.hidden = !chosen.has(s.dataset.for);
  const any = sections.some(s => !s.hidden);
  $('setupTitle').textContent = any ? 'Set them up' : 'Almost done';
  $('setupText').textContent = any ? 'Skip anything you like: everything here is also in Settings.' : 'Your widgets need nothing else.';
  go(true);
  if (chosen.has('claude')) showClaude();
});
$('back').addEventListener('click', () => go(false));

// ---------- Accounts: saved and tried when you leave the field ----------
const status = (el, text, tone = '') => { el.textContent = text; el.className = `status ${tone}`; };
async function saveAccount(kind) {
  const el = $(`${kind}Status`), next = { ...accounts };
  for (const i of all('[name]')) next[i.name] = i.value.trim();
  if (Object.keys(next).every(k => next[k] === accounts[k])) return;
  status(el, 'Checking…');
  try {
    await invoke('save_accounts', { accounts: next, token: '' });
    accounts = next;
    Widgets.forget(kind);
    status(el, ...accountStatus(await Widgets.load(kind)));
  } catch (e) { status(el, String(e), 'bad'); }
}
for (const i of all('[name]')) i.addEventListener('change', () => { saving = saveAccount(i.name.split('_')[0]); });

let busy = false;
function claudeSays(text, tone, line, button) {
  status($('claudeStatus'), text, tone);
  if (line) $('claudeText').textContent = line;
  const b = $('claudeButton');
  b.hidden = !button || button === 'Disconnect'; b.disabled = busy; b.textContent = button; b.classList.toggle('main', button === 'Connect');
}
const showClaude = async () => claudeSays(...await claudeStatus(await Widgets.load('claude')));
$('claudeButton').addEventListener('click', async () => {
  if ($('claudeButton').textContent === 'Connect') {
    busy = true; claudeSays('Connecting…', '', '', 'Connect');
    const error = await invoke('claude_connect', { on: true }).then(() => 0, claudeError);
    busy = false;
    if (error) return claudeSays(error, 'bad', '', 'Connect');
  }
  showClaude();
});

// ---------- Options ----------
for (const [button, folder] of [['pickFile', false], ['pickFolder', true]]) $(button).addEventListener('click', async () => {
  const path = await invoke('pick_photo', { folder });
  if (path) { opts.photo = { path, folder }; $('photoPath').textContent = $('photoPath').title = path; }
});
for (const id of ['name', 'date']) $(id).addEventListener('change', e => {
  const value = e.target.value.trim();
  if (value) opts.countdown = { yearly: false, ...opts.countdown, [id]: value };
});
const findCity = () => findCities($('city').value.trim(), t => status($('cityStatus'), t), $('cities'), city => {
  opts.weather = city;
  $('city').value = city.city; $('cities').replaceChildren(); status($('cityStatus'), 'Ready', 'good');
});
$('findCity').addEventListener('click', findCity);
$('city').addEventListener('keydown', e => { if (e.key === 'Enter') findCity(); });

$('finish').addEventListener('click', async e => {
  e.target.disabled = true; e.target.textContent = 'Adding…';
  await saving;
  const widgets = kinds.filter(k => chosen.has(k.name)).map(k => [k.name, opts[k.name] || {}]);
  await invoke('finish_welcome', { widgets, autostart: $('autostart').checked });   // closes this window
});

addEventListener('contextmenu', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
(async () => {
  ({ kinds, accounts } = await invoke('get_settings'));
  for (const i of all('[name]')) i.value = accounts[i.name];
  const { name, date } = Widgets.optionsOf('countdown');
  $('name').value = name; $('date').value = date;
  showKinds(); count();
  drawPicture().then(showKinds);
  showWallpaper().catch(() => { /* keep the plain background */ });
})();
