// The widgets themselves: load the data, then draw it to fit any width and height.
// Shared by the desktop windows (app.js) and the preview in Settings (settings.js).
const Widgets = (() => {
  const { invoke } = window.__TAURI__.core;
  const BASE = { claude: [340, 176], github: [340, 176], gitlab: [340, 176], clock: [162, 162], battery: [162, 162] };
  const TITLES = { claude: 'Claude', github: 'GitHub', gitlab: 'GitLab', clock: 'Clock', battery: 'Battery' };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ---------- Text ----------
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
  const note = (kind, text) => `<header><h1>${TITLES[kind]}</h1></header><p class="note mut">${text}</p>`;

  // ---------- Drawing. b: the space inside the padding (w, h) and the text size (em), in pixels ----------
  const draw = {
    claude({ data }, b, bars) {
      if (!data) return note('claude', 'No data yet. Open Claude Code once to get started.');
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
      const problem = { user: `No such user. Check the name in ${link}.`, token: `The token was rejected. Add a new one in ${link}.`, offline: 'No connection. Trying again soon.' }[error];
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
        cells += `<i data-l="${days[key(d)]?.[1] || 0}" title="${md(d)}: ${plural(count(d), 'contribution')}"></i>`;
      let streak = 0;
      for (let d = count(today) ? today : addDays(today, -1); count(d); d = addDays(d, -1)) streak++;
      const total = Object.values(days).reduce((s, [n]) => s + n, 0).toLocaleString('en');
      const right = { token: 'token expired', offline: `offline since ${hm(new Date(at))}` }[error] || (error ? 'could not refresh' : `Streak <b>${plural(streak, 'day')}</b>`);
      return `<header><h1>${TITLES[kind]}</h1><span class="mut"><b>${total}</b> ${b.w < 15 * b.em ? 'a year' : 'in the last year'}</span></header>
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
    }
  };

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
    }
  };
  // all windows share localStorage, so each kind needs its own entry
  const cached = kind => { try { return JSON.parse(localStorage[`days-${kind}`]); } catch { return null; } };

  async function load(kind) {
    try {
      if (kind === 'claude') return { data: JSON.parse(await invoke('claude_usage')) };
      if (kind === 'battery') return { data: await invoke('battery') };
      if (kind === 'clock') return {};
      const days = parse[kind](await invoke('contributions', { kind, after: key(addDays(new Date(), -366)) }));
      const data = { days, at: Date.now() };
      localStorage[`days-${kind}`] = JSON.stringify(data);
      return { data };
    } catch (e) {
      const error = String(e?.message || e);
      return { data: error === 'user' ? null : cached(kind), error };   // never show old data under a wrong name
    }
  }

  function tick(card) {
    const hand = c => card.querySelector(`.clock .${c}`);
    if (!hand('s')) return;
    const d = new Date(), sec = d.getSeconds(), min = d.getMinutes() + sec / 60;
    for (const [c, deg] of [['s', sec * 6], ['m', min * 6], ['h', (d.getHours() % 12 + min / 60) * 30]])
      hand(c).setAttribute('transform', `rotate(${deg} 50 50)`);
  }

  return {
    TITLES, load, cached, tick,
    forget: kind => localStorage.removeItem(`days-${kind}`),
    // draw a widget into a .card element of w x h pixels
    paint(card, kind, state, w, h, look) {
      const bars = kind === 'claude' && look.claude_style === 'bars';
      const [bw, bh] = bars ? [320, 140] : BASE[kind], em = clamp(12 * Math.min(w / bw, h / bh), 11, 20);
      const [px, py] = kind === 'clock' ? [em * 1.08, em * 1.08] : [em * 1.6, em * 1.15];
      const b = { w: w - 2 * px, h: h - 2 * py, em };
      const html = draw[kind] ? draw[kind](state, b, bars) : draw.contributions(kind, state, b);
      card.dataset.w = kind;
      card.style.fontSize = `${em}px`;
      card.style.padding = `${py}px ${px}px`;
      if (card.painted !== html) { card.innerHTML = html; card.painted = html; }
      tick(card);
    }
  };
})();
