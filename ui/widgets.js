// The widgets themselves: load the data, then draw it to fit any width and height.
// Shared by the desktop windows (app.js) and the preview in Settings (settings.js).
const Widgets = (() => {
  const { invoke } = window.__TAURI__.core;
  // the size at which text is 12 px
  const BASE = { claude: [340, 176], code: [340, 176], github: [340, 176], gitlab: [340, 176], clock: [162, 162], battery: [162, 162],
    photo: [340, 226], calendar: [300, 240], countdown: [162, 162], weather: [340, 176] };
  const TITLES = { claude: 'Claude', code: 'Claude Code', github: 'GitHub', gitlab: 'GitLab', clock: 'Clock', battery: 'Battery',
    photo: 'Photo', calendar: 'Calendar', countdown: 'Countdown', weather: 'Weather' };
  // options of a new widget; saved ones are laid over these
  const OPTIONS = {
    photo: { path: '', folder: false, minutes: 60 },
    calendar: { lunar: false, sunday: false },
    countdown: { name: 'New Year', date: '2027-01-01', yearly: true },
    weather: { city: '', lat: null, lon: null, fahrenheit: false }
  };
  const kindOf = id => id.split('-')[0];
  const optionsOf = (id, saved) => ({ ...OPTIONS[kindOf(id)], ...saved });
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- Text ----------
  const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = n => String(n).padStart(2, '0');
  const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const md = d => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const isToday = d => key(d) === key(new Date());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

  const ring = (size, percent, r, inner) => {
    const len = 2 * Math.PI * r, c = r + 5;
    return `<svg class="ring" style="width:${size}px;height:${size}px" viewBox="0 0 ${2 * c} ${2 * c}"><circle cx="${c}" cy="${c}" r="${r}"/>
      ${percent > 0 ? `<circle class="val" cx="${c}" cy="${c}" r="${r}" transform="rotate(-90 ${c} ${c})" stroke-dasharray="${len}" stroke-dashoffset="${len * (1 - Math.min(percent, 100) / 100)}"/>` : ''}${inner}</svg>`;
  };
  const note = (kind, text, title = TITLES[kind]) => `<header><h1>${title}</h1></header><p class="note mut">${text}</p>`;

  // ---------- Drawing. b: the space inside the padding (w, h) and the text size (em), in pixels ----------
  const draw = {
    claude({ data }, b, bars) {
      if (!data) return note('claude', 'Shows your plan usage from Claude Code. Connect it in <u data-settings>Settings</u>.');
      const limit = kind => {
        const l = data.limits?.find(x => x.kind === kind), reset = l?.resetsAt && new Date(l.resetsAt);
        const over = reset && reset <= new Date();          // past the reset time, no newer reading yet
        const when = reset && (isToday(reset) ? hm(reset) : `${DAYS[reset.getDay()]} ${hm(reset)}`);
        const text = short => !l ? 'no data' : over ? 'just reset' : when ? (short ? when : `resets ${when}`) : '';
        return { name: kind === 'five_hour' ? '5 hours' : 'Week', p: !l || over ? 0 : Math.round(l.percentUsed), text };
      };
      const limits = ['five_hour', 'seven_day'].map(limit), at = new Date(data.updatedAt), narrow = b.w < 15 * b.em;
      const updated = isToday(at) ? hm(at) : narrow ? md(at) : `${md(at)}, ${hm(at)}`;
      const header = `<header><h1>Claude</h1><span class="mut">${narrow ? '' : 'updated '}${updated}</span></header>`;
      const free = b.h - 2.2 * b.em;                        // below the header

      if (bars) {
        // the reset time goes next to the name, or under the bar, or away when there is no room
        const below = narrow && free > 8.8 * b.em, thick = clamp((free / 2 - (below ? 3.6 : 2.2) * b.em) * .5, .55 * b.em, 1.5 * b.em);
        const row = ({ name, p, text }) => {
          const sub = `<span class="mut">${text(b.w < 19 * b.em)}</span>`;
          return `<div class="bar"><div><strong>${name}</strong>${narrow ? '' : sub}<b>${p}%</b></div>
            <i style="height:${thick.toFixed(1)}px"><i style="width:${Math.min(p, 100)}%"></i></i>${below ? sub : ''}</div>`;
        };
        return `${header}<div class="bars">${limits.map(row).join('')}</div>`;
      }

      // rings with the text under them or beside them, in columns or stacked: whichever makes the rings largest
      const col = (b.w - 1.2 * b.em) / 2, half = (free - .8 * b.em) / 2, under = 3.3 * b.em, beside = 8.6 * b.em;
      const [size, layout] = [[Math.min(col, free - under), ''], [Math.min(col - beside, free), 'beside'],
        [Math.min(b.w, half - under), 'stacked'], [Math.min(b.w - beside, half), 'stacked beside']].reduce((x, y) => y[0] > x[0] ? y : x);
      const room = layout === 'stacked' ? b.w : layout ? beside : col;
      const block = ({ name, p, text }) => `<div class="limit">${ring(Math.floor(size), p, 29, `<text x="34" y="35">${p}%</text>`)}
        <div><strong>${name}</strong><span class="mut">${text(room < 7.6 * b.em)}</span></div></div>`;
      return `${header}<div class="limits ${layout}">${limits.map(block).join('')}</div>`;
    },

    contributions(kind, { data, error }, b) {
      const link = '<u data-settings>Settings</u>';
      if (error === 'config') return note(kind, `No account yet. Add it in ${link}.`);
      const problem = { missing: 'No Claude Code sessions on this PC yet.', user: `No such user. Check the name in ${link}.`, token: `The token was rejected. Add a new one in ${link}.`, offline: 'No connection. Trying again soon.' }[error];
      if (!data) return note(kind, problem || (error ? `Could not load (${esc(error)}).` : 'Loading…'));
      const { days, at } = data;
      if (kind === 'gitlab' && !Object.keys(days).length) return note(kind, problem || `No public activity. To count private projects, add a token in ${link}.`);

      // the height decides the cell size (but at least 8 weeks must fit), the width decides how many weeks to show
      const free = b.h - 3.8 * b.em;
      let cell = Math.max(5, Math.floor(Math.min(free / 8.5, b.w / 10))), gap = Math.max(2, Math.round(cell / 4));
      while (cell > 5 && 7 * cell + 6 * gap > free) { cell--; gap = Math.max(2, Math.round(cell / 4)); }
      const weeks = clamp(Math.floor((b.w + gap) / (cell + gap)), 1, 53);
      const full = weeks < 53 || (b.w - 53 * cell) / 52 <= cell * .6;

      const today = new Date(), count = d => days[key(d)]?.[0] || 0;
      let cells = '';
      for (let d = addDays(today, -today.getDay() - 7 * (weeks - 1)); d <= today; d = addDays(d, 1))   // weeks start on Sunday, like GitHub
        cells += `<i data-l="${days[key(d)]?.[1] || 0}" title="${md(d)}: ${plural(count(d), kind === 'code' ? 'message' : 'contribution')}"></i>`;
      let streak = 0;
      for (let d = count(today) ? today : addDays(today, -1); count(d); d = addDays(d, -1)) streak++;
      const total = Object.values(days).reduce((s, [n]) => s + n, 0).toLocaleString('en');
      const right = { token: 'token expired', offline: `offline since ${hm(new Date(at))}` }[error] || (error ? 'could not refresh' : `Streak <b>${plural(streak, 'day')}</b>`);
      return `<header><h1>${TITLES[kind]}</h1><span class="mut"><b>${total}</b> ${kind === 'code' ? 'messages' : b.w < 15 * b.em ? 'a year' : 'in the last year'}</span></header>
        <div class="grid" style="--cell:${cell}px;--gap:${gap}px;justify-content:${full ? 'space-between' : 'center'}">${cells}</div>
        <footer class="mut"><span>Today <b>${count(today)}</b></span><span>${right}</span></footer>`;
    },

    battery({ data }, b) {
      if (!data) return '<p class="note mut">No battery on this PC.</p>';
      const { percent, plugged, charging, seconds_left: t } = data;
      const left = t == null ? 'On battery' : t < 3600 ? `${Math.max(1, Math.round(t / 60))} min left` : `${Math.floor(t / 3600)}h ${pad(Math.floor(t % 3600 / 60))}m left`;
      const wide = b.w > b.h * 1.35, narrow = !wide && b.w < 10.5 * b.em;
      const text = wide ? 3.2 * b.em : (narrow ? 3.6 : 2.4) * b.em;
      const size = Math.floor(wide ? Math.min(b.h, b.w - 7.5 * b.em) : Math.min(b.w, b.h - text));
      const inner = `<path class="laptop" d="M30 34.500a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3V54H30zM24 58h46"/>${plugged ? '<path class="bolt" d="M50.500-4 39 8.500h6.500L43.500 17 55 4.500h-6.500z"/>' : ''}`;
      return `<div class="battery${wide ? ' wide' : ''}${narrow ? ' narrow' : ''}${percent <= 20 && !plugged ? ' low' : ''}">${ring(size, percent, 42, inner)}
        <div class="pct"><b>${percent}%</b><span class="mut">${charging ? 'Charging' : plugged ? 'Plugged in' : left}</span></div></div>`;
    },

    clock(_, b) {
      const at = (r, deg) => [50 + r * Math.sin(deg * Math.PI / 180), 50 - r * Math.cos(deg * Math.PI / 180)].map(v => v.toFixed(2));
      let face = '';
      for (let i = 0; i < 60; i++) {
        const [[x1, y1], [x2, y2]] = [at(47.5, i * 6), at(i % 5 ? 45.5 : 43.5, i * 6)];
        face += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="tick${i % 5 ? '' : ' hour'}"/>`;
      }
      for (let n = 1; n <= 12; n++) { const [x, y] = at(36.5, n * 30); face += `<text x="${x}" y="${y}">${n}</text>`; }
      const size = Math.floor(Math.min(b.w, b.h));
      return `<svg class="clock" style="width:${size}px;height:${size}px" viewBox="0 0 100 100" role="img" aria-label="Clock"><circle class="face" cx="50" cy="50" r="50"/>${face}
        <path class="hand h" d="M50 50V27"/><path class="hand m" d="M50 50V13"/>
        <g class="s"><path d="M50 60V9"/><circle cx="50" cy="50" r="2.6"/></g><circle class="pin" cx="50" cy="50" r="1"/></svg>`;
    },

    photo({ data, error }) {
      if (data) return `<img src="${data.url}" alt="" draggable="false">`;
      const link = '<u data-settings>Settings</u>';
      const text = { config: `Choose a photo in ${link}.`, missing: `The photo or folder is gone. Choose another in ${link}.`, empty: 'No photos in this folder.', 'too big': 'This photo is too large.' }[error];
      return `<p class="note mut">${text || (error ? 'This photo cannot be shown.' : '')}</p>`;
    },

    countdown(_, b, o) {
      const [y, m, d] = o.date.split('-').map(Number), now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      if (!y) return note('countdown', 'Set a date in <u data-settings>Settings</u>.');
      let to = Date.UTC(y, m - 1, d);
      if (o.yearly) { to = Date.UTC(now.getFullYear(), m - 1, d); if (to < today) to = Date.UTC(now.getFullYear() + 1, m - 1, d); }
      const n = Math.round((to - today) / 864e5), date = new Date(to), year = date.getUTCFullYear();
      const when = `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}${year === now.getFullYear() ? '' : `, ${year}`}`;
      const big = n ? Math.abs(n).toLocaleString('en') : 'Today', unit = !n ? '' : `${Math.abs(n) === 1 ? 'day' : 'days'} ${n > 0 ? 'left' : 'ago'}`;
      const name = `<h1>${esc(o.name || 'Countdown')}</h1>`, chars = big.length * .6;
      if (b.w > b.h * 1.6) {
        const size = Math.floor(Math.min(b.h, (b.w - 8 * b.em) / chars, 7 * b.em));
        return `<div class="count wide"><b class="big" style="font-size:${size}px">${big}</b><div>${name}<span>${unit}</span><span class="mut">${when}</span></div></div>`;
      }
      const size = Math.floor(Math.min(b.h - 4.6 * b.em, b.w / chars, 7 * b.em));
      return `${name}<b class="big" style="font-size:${size}px">${big}</b><div class="count"><span>${unit}</span><span class="mut">${when}</span></div>`;
    },

    calendar(_, b, o) {
      const now = new Date(), y = now.getFullYear(), m = now.getMonth(), first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
      const skip = (first.getDay() + (o.sunday ? 0 : 6)) % 7, rows = Math.ceil((skip + days) / 7);
      const cw = b.w / 7, ch = (b.h - 3.5 * b.em) / rows;           // below the month and the names of the days
      const lunar = o.lunar && cw >= 2.1 * b.em && ch >= 2.2 * b.em, font = clamp(Math.min(cw * .42, ch * (lunar ? .4 : .55)), 11, 26);
      const moon = d => { const l = Lunar(d); return l.day === 1 || d.getDate() === 1 ? `${l.day}/${l.month}` : l.day; };
      let cells = '';
      for (let i = 0; i < 7; i++) cells += `<span class="mut">${DAYS[(i + (o.sunday ? 0 : 1)) % 7][0]}</span>`;
      for (let d = 1; d <= days; d++) {
        const date = new Date(y, m, d), off = date.getDay() % 6 === 0;
        cells += `<i class="${off ? 'off' : ''}${d === now.getDate() ? ' today' : ''}"${d === 1 ? ` style="grid-column:${skip + 1}"` : ''}>${d}${lunar ? `<small>${moon(date)}</small>` : ''}</i>`;
      }
      const l = o.lunar && Lunar(now), right = l ? `Lunar ${l.day}/${l.month}${l.leap ? ' leap' : ''}` : `${DAYS[now.getDay()]} ${now.getDate()}`;
      return `<header><h1>${FULL_MONTHS[m]}${b.w < 17 * b.em ? '' : ` ${y}`}</h1><span class="mut">${right}</span></header>
        <div class="month" style="--day:${font.toFixed(1)}px;--rows:${rows};--dot:${Math.floor(Math.min(cw, ch) - 1)}px">${cells}</div>`;
    },

    weather({ data, error }, b, o) {
      const city = esc(o.city.split(',')[0]) || TITLES.weather;
      if (!data) return note('weather', error === 'config' ? 'Choose a city in <u data-settings>Settings</u>.' : error === 'offline' ? 'No connection. Trying again soon.' : error ? `Could not load (${esc(error)}).` : 'Loading…', city);
      const deg = c => `${Math.round(o.fahrenheit ? c * 9 / 5 + 32 : c)}°`, { now, days } = data;
      const [icon, text] = sky(now.code), today = key(new Date()), next = days.filter(d => d.date > today), t = days.find(d => d.date === today);
      const right = error ? `offline since ${hm(new Date(data.at))}` : t ? `${deg(t.min)} – ${deg(t.max)}` : '';
      const tall = b.h >= 11.4 * b.em, wide = !tall && b.w >= 19 * b.em;
      const count = Math.min(next.length, 5, Math.floor((wide ? b.w - 11 * b.em : b.w) / (3.4 * b.em)));
      const list = (tall || wide) && count > 1 ? `<div class="days">${next.slice(0, count).map(d =>
        `<div><span class="mut">${DAYS[new Date(`${d.date}T12:00`).getDay()]}</span>${art(sky(d.code)[0], 1, 1.9)}<b>${deg(d.max)}</b><span class="mut">${deg(d.min)}</span></div>`).join('')}</div>` : '';
      return `<header><h1>${city}</h1>${b.w > (city.length * .62 + right.length * .6 + 1) * b.em ? `<span class="mut">${right}</span>` : ''}</header>
        <div class="weather${wide ? ' wide' : ''}"><div class="now">${art(icon, now.day, 3.1)}<div><b>${deg(now.temp)}</b><span class="mut">${text}</span></div></div>${list}</div>`;
    }
  };

  // ---------- Weather pictures ----------
  // WMO code -> [picture, text]
  const sky = c => c === 0 ? ['clear', 'Clear'] : c <= 2 ? ['partly', 'Partly cloudy'] : c === 3 ? ['cloud', 'Cloudy'] : c <= 48 ? ['fog', 'Fog']
    : c <= 57 ? ['rain', 'Drizzle'] : c <= 67 ? ['rain', 'Rain'] : c <= 77 ? ['snow', 'Snow'] : c <= 82 ? ['rain', 'Showers'] : c <= 86 ? ['snow', 'Snow showers'] : ['storm', 'Thunderstorm'];
  const SUN = '<g class="sun"><circle cx="12" cy="12" r="4.6"/><path d="M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400"/></g>';
  const MOON = '<path class="moon" d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z"/>';
  const cloud = y => `<path class="cloud" transform="translate(0 ${y})" d="M7 18a4.200 4.200 0 0 1-.4-8.400 5.600 5.600 0 0 1 10.700-1 4.800 4.800 0 0 1-.3 9.400z"/>`;
  function art(name, day, size) {
    const inner = {
      clear: day ? SUN : MOON,
      partly: `<g transform="translate(${day ? '7 -2' : '8.500 -1'}) scale(.7)">${day ? SUN : MOON}</g>${cloud(2)}`,
      cloud: cloud(-.5),
      fog: `${cloud(-3)}<path class="fog" d="M5 18.500h14M7.500 21.500h9"/>`,
      rain: `${cloud(-3)}<path class="drop" d="M8.500 17.500l-1.200 3.500M12.600 17.500l-1.200 3.500M16.700 17.500l-1.200 3.500"/>`,
      snow: `${cloud(-3)}<path class="drop" d="M7.500 18.200v0M12 18.200v0M16.500 18.200v0M9.700 21.500v0M14.200 21.500v0"/>`,
      storm: `${cloud(-3)}<path class="sun" d="M13 14l-4 5h3l-1.200 4 4.200-5.500h-3z"/>`
    }[name];
    return `<svg class="art" viewBox="0 0 24 24" style="width:${size}em;height:${size}em" aria-hidden="true">${inner}</svg>`;
  }

  // ---------- Data. Every loader returns { data, error }; a failed refresh keeps the last good data ----------
  // -> { 'YYYY-MM-DD': [count, level 0-4] }
  const parse = {
    github(html) {
      const doc = new DOMParser().parseFromString(html, 'text/html'), days = {}, tips = {};
      doc.querySelectorAll('tool-tip[for]').forEach(t => { tips[t.getAttribute('for')] = t.textContent; });
      doc.querySelectorAll('td[data-date]').forEach(td => {
        days[td.dataset.date] = [parseInt((tips[td.id] || '').replace(/,/g, ''), 10) || 0, +td.dataset.level || 0];
      });
      if (!Object.keys(days).length) throw 'unexpected page';
      return days;
    },
    gitlab(text) {
      let counts; try { counts = JSON.parse(text); } catch { throw 'unexpected answer'; }
      if (Array.isArray(counts)) {          // event dates (token) -> count per local day
        const dates = counts; counts = {};
        for (const t of dates) { const k = key(new Date(t)); counts[k] = (counts[k] || 0) + 1; }
      }
      const days = {};
      for (const [d, n] of Object.entries(counts)) days[d] = [n, n < 1 ? 0 : n < 10 ? 1 : n < 20 ? 2 : n < 30 ? 3 : 4];
      return days;
    },
    // [half hours since 1970, count] -> count per local day; the level compares a day with the other active days
    code(times) {
      const counts = {}, days = {}, first = key(addDays(new Date(), -366));
      for (const [t, n] of times) { const k = key(new Date(t * 1800e3)); if (k >= first) counts[k] = (counts[k] || 0) + n; }
      const all = Object.values(counts).sort((a, b) => a - b), at = q => all[Math.floor((all.length - 1) * q)];
      for (const [d, n] of Object.entries(counts)) days[d] = [n, n > at(.75) ? 4 : n > at(.5) ? 3 : n > at(.25) ? 2 : 1];
      return days;
    }
  };
  // all windows share localStorage, so each widget needs its own entry
  const cached = id => { try { return JSON.parse(localStorage[`days-${id}`]); } catch { return null; } };

  // which photo of a folder it is time for
  const turn = o => o.folder ? Math.floor(Date.now() / (o.minutes * 60e3)) : 0;
  let shown = '';
  // keep only a reduced copy: a full photo can take 100 MB of memory
  async function photo(id, o) {
    const full = await createImageBitmap(new Blob([await invoke('photo', { id, turn: turn(o) })]));
    const k = Math.min(1, 1400 / Math.max(full.width, full.height));
    const small = new OffscreenCanvas(Math.round(full.width * k), Math.round(full.height * k)), g = small.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(full, 0, 0, small.width, small.height);
    full.close();
    const url = URL.createObjectURL(await small.convertToBlob({ type: 'image/webp', quality: .9 })), old = shown;
    shown = url;
    setTimeout(() => URL.revokeObjectURL(old), 2e3);
    return { url };
  }
  const forecast = ({ current: c, daily: d }) => ({
    now: { temp: c.temperature_2m, code: c.weather_code, day: c.is_day },
    days: d.time.map((date, i) => ({ date, code: d.weather_code[i], max: d.temperature_2m_max[i], min: d.temperature_2m_min[i] })), at: Date.now()
  });

  async function load(id, options) {
    const kind = kindOf(id);
    try {
      if (kind === 'claude') return { data: JSON.parse(await invoke('claude_usage')) };
      if (kind === 'code') return { data: { days: parse.code(await invoke('claude_activity')), at: Date.now() } };
      if (kind === 'battery') return { data: await invoke('battery') };
      if (kind === 'photo') return { data: await photo(id, options) };
      if (!REMOTE.includes(kind)) return {};
      const data = kind === 'weather' ? forecast(JSON.parse(await invoke('weather', { id })))
        : { days: parse[kind](await invoke('contributions', { kind, after: key(addDays(new Date(), -366)) })), at: Date.now() };
      localStorage[`days-${id}`] = JSON.stringify(data);
      return { data };
    } catch (e) {
      const error = String(e?.message || e);
      return { data: error === 'user' || error === 'config' || kind === 'photo' ? null : cached(id), error };   // never show old data under a wrong name
    }
  }

  const REMOTE = ['github', 'gitlab', 'weather'];     // fetched now and then, and kept in localStorage

  // what is filled in: rings and bars, from the value on the screen now, so a new reading can interrupt the last one
  const SPRING = getComputedStyle(document.documentElement).getPropertyValue('--spring') || 'ease-out';
  const levels = card => [...card.querySelectorAll('.ring .val, .bar i i')].map(el => {
    const css = getComputedStyle(el);
    return el.matches('.val') ? { el, prop: 'strokeDashoffset', unit: 'px', value: parseFloat(css.strokeDashoffset), empty: +el.getAttribute('stroke-dasharray') }
      : { el, prop: 'width', unit: '%', value: parseFloat(css.width) / (el.parentNode.clientWidth || 1) * 100, empty: 0 };
  });

  function tick(card) {
    const hand = c => card.querySelector(`.clock .${c}`);
    if (!hand('s')) return;
    const d = new Date(), sec = d.getSeconds(), min = d.getMinutes() + sec / 60;
    for (const [c, deg] of [['s', sec * 6], ['m', min * 6], ['h', (d.getHours() % 12 + min / 60) * 30]])
      hand(c).setAttribute('transform', `rotate(${deg} 50 50)`);
  }

  return {
    TITLES, REMOTE, kindOf, optionsOf, load, cached, tick, turn,
    forget: id => localStorage.removeItem(`days-${id}`),
    // draw a widget into a .card element of w x h pixels
    paint(card, id, state, w, h, look, options) {
      const kind = kindOf(id), bars = kind === 'claude' && look.claude_style === 'bars';
      const [bw, bh] = bars ? [320, 140] : BASE[kind], em = clamp(12 * Math.min(w / bw, h / bh), 11, 20);
      const [px, py] = kind === 'photo' && state.data ? [0, 0] : kind === 'clock' ? [em * 1.08, em * 1.08] : [em * 1.6, em * 1.15];
      const b = { w: w - 2 * px, h: h - 2 * py, em };
      const html = draw[kind] ? draw[kind](state, b, kind === 'claude' ? bars : options) : draw.contributions(kind, state, b);
      card.dataset.w = kind;
      card.style.fontSize = `${em}px`;
      card.style.padding = `${py}px ${px}px`;
      if (card.painted !== html) {
        const before = card.dataset.id === id ? levels(card) : [];
        card.innerHTML = html; card.painted = html; card.dataset.id = id;
        levels(card).forEach((now, i) => {
          const from = before[i]?.value ?? now.empty;
          if (Math.abs(from - now.value) > .5) now.el.animate([{ [now.prop]: from + now.unit }, { [now.prop]: now.value + now.unit }], { duration: 500, easing: SPRING });
        });
      }
      tick(card);
    }
  };
})();
