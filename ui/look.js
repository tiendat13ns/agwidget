// Appearance shared by the widgets and the preview in Settings: turns the saved look into CSS variables
const Look = (() => {
  const DEFAULTS = { theme: 'auto', tint: '', opacity: 68, blur: 18, radius: 22, colors: {}, claude_style: 'rings' };
  // [light, dark]
  const COLORS = { claude: ['#d9683f', '#e07a53'], github: ['#22a84f', '#3fdc72'], gitlab: ['#7a5cf0', '#a48bff'],
    clock: ['#f5921e', '#f5921e'], battery: ['#22a84f', '#3fdc72'] };
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const luminance = hex => [1, 3, 5].reduce((s, i, n) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return s + [.2126, .7152, .0722][n] * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  }, 0);
  const isDark = l => l.tint ? luminance(l.tint) < .3 : l.theme === 'dark' || (l.theme === 'auto' && mq.matches);
  return {
    DEFAULTS, mq,
    color: (l, kind) => l.colors[kind] || COLORS[kind][+isDark(l)],
    background: l => l.tint || (isDark(l) ? '#16141c' : '#ffffff'),
    apply(l, el) {
      const ink = isDark(l) ? '#ffffff' : '#1d1b22';
      const vars = {
        '--ink': ink, '--mut': ink + 'c7', '--track': ink + (isDark(l) ? '1f' : '1c'), '--rim': isDark(l) ? '#ffffff1a' : '#ffffff80',
        '--tint': `color-mix(in srgb, ${this.background(l)} ${l.opacity}%, transparent)`, '--r': l.radius + 'px', '--blur': l.blur + 'px'
      };
      for (const k in vars) el.style.setProperty(k, vars[k]);
    }
  };
})();
