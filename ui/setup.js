// Shared by the welcome window and Settings
const { invoke } = window.__TAURI__.core;
const { emit, listen } = window.__TAURI__.event;
const $ = id => document.getElementById(id);
const all = q => document.querySelectorAll(q);

// ---------- Pictures of the kinds ----------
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


// ---------- Gallery ----------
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
// draw one kind of widget with its example data
function sample(el, k, look, room = 150, tall = 84) {
  const [w, h] = k.size, color = Look.color(look, k.name);
  Look.apply({ ...look, material: 'frosted', opacity: Math.max(look.opacity, 60), radius: Math.min(look.radius, 24) }, el);
  el.style.setProperty('--c', color); el.style.setProperty('--on', Look.on(color));
  Object.assign(el.style, { width: `${w}px`, height: `${h}px`, scale: Math.min(room / w, tall / h) });
  Widgets.paint(el, k.name, example(k.name), w, h, look, Widgets.optionsOf(k.name, EXAMPLE[k.name]));
}

// the wallpaper behind the window and the examples
async function showWallpaper() {
  const blob = new Blob([await invoke('wallpaper_image')]);
  document.body.style.setProperty('--wall', `url(${URL.createObjectURL(blob)})`);
  return blob;
}

// ---------- Accounts ----------
// [text, tone] for what Widgets.load returned
function accountStatus({ data, error } = {}) {
  const problem = { config: '', user: 'User not found', token: 'Token rejected', offline: 'No connection' }[error];
  if (error) return [problem ?? `Could not load (${error})`, 'bad'];
  return Object.keys(data.days).length ? ['Connected', 'good'] : ['Connected, but no public activity', ''];
}
// [status, tone, explanation, button]
async function claudeStatus({ data } = {}) {
  const [on, found] = await invoke('claude_state'), fresh = data && Date.now() - new Date(data.updatedAt) < 8 * 864e5;
  if (on && fresh) return ['Connected', 'good', 'Updates while you use Claude Code.', 'Disconnect'];
  if (on) return ['Waiting for the first numbers', '', 'Send a message in a new Claude Code session. Needs a plan with usage limits, such as Pro or Max.', 'Disconnect'];
  if (fresh) return ['Connected', 'good', 'Another plugin on this PC already shares your plan usage.', ''];
  if (!found) return ['Claude Code not found', 'bad', 'Install Claude Code on this PC, then check again.', 'Check again'];
  return ['', '', 'Adds a small plugin to Claude Code that saves your plan usage on this PC. It does not read your chats or your login.', 'Connect'];
}
const claudeError = e => ({ missing: 'Claude Code not found', old: 'Update Claude Code first' }[e] || String(e));

// ---------- Find a city: fills `list` with buttons ----------
async function findCities(name, say, list, choose) {
  if (name.length < 2) return say('Type a city name');
  say('Searching…'); list.replaceChildren();
  try {
    const found = JSON.parse(await invoke('find_city', { name })).results || [];
    say(found.length ? 'Choose one' : 'No city with that name');
    list.replaceChildren(...found.map(f => {
      const b = document.createElement('button'), city = [f.name, f.admin1, f.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ');
      b.type = 'button'; b.textContent = city;
      b.addEventListener('click', () => choose({ city, lat: f.latitude, lon: f.longitude }));
      return b;
    }));
  } catch (e) { say(e === 'offline' ? 'No connection' : `Could not search (${e})`); }
}
