// Appearance shared by the widgets and the preview in Settings: turns the saved look into CSS variables
const Look = (() => {
  const DEFAULTS = { theme: 'auto', tint: '', opacity: 68, blur: 18, radius: 22, colors: {}, claude_style: 'rings', material: 'frosted' };
  // [light, dark]
  const COLORS = { claude: ['#d9683f', '#e07a53'], code: ['#d9683f', '#e07a53'], github: ['#22a84f', '#3fdc72'], gitlab: ['#7a5cf0', '#a48bff'],
    clock: ['#f5921e', '#f5921e'], battery: ['#22a84f', '#3fdc72'],
    photo: ['#8a1fd6', '#b983ff'], calendar: ['#d9303e', '#ff4d55'], countdown: ['#8a1fd6', '#c08bff'], weather: ['#1f7fe0', '#63b3ff'] };
  const mq = matchMedia('(prefers-color-scheme: dark)');
  // Windows settings: Transparency effects off, and a contrast theme
  const solid = matchMedia('(prefers-reduced-transparency: reduce)'), strong = matchMedia('(prefers-contrast: more)');
  const luminance = hex => [1, 3, 5].reduce((s, i, n) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return s + [.2126, .7152, .0722][n] * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  }, 0);
  const isDark = l => l.tint ? luminance(l.tint) < .3 : l.theme === 'dark' || (l.theme === 'auto' && mq.matches);
  return {
    DEFAULTS, mq, isDark,
    // a color can be set for one widget ("photo-2") or, by a palette, for its kind ("photo")
    color(l, id) { const kind = id.split('-')[0]; return l.colors[id] || l.colors[kind] || COLORS[kind][+isDark(l)]; },
    // black or white, whichever is easier to read on this color
    on: hex => luminance(hex) > .36 ? '#1d1b22' : '#ffffff',
    background: l => l.tint || (isDark(l) ? '#16141c' : '#ffffff'),
    apply(l, el) {
      const dark = isDark(l), ink = dark ? '#ffffff' : '#1d1b22';
      const opacity = strong.matches ? 100 : solid.matches ? Math.max(l.opacity, 94) : l.opacity;
      const vars = {
        '--ink': ink, '--mut': ink + (strong.matches ? '' : 'c7'), '--track': ink + (dark ? '1f' : '1c'),
        '--rim': strong.matches ? ink : dark ? '#ffffff17' : '#ffffff70', '--lit': dark ? '#ffffff2e' : '#ffffffb0',
        '--tint': `color-mix(in srgb, ${this.background(l)} ${opacity}%, transparent)`, '--r': l.radius + 'px', '--blur': l.blur + 'px'
      };
      for (const k in vars) el.style.setProperty(k, vars[k]);
      el.dataset.material = l.material;
    }
  };
})();
