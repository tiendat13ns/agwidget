// Liquid glass: a clear pane whose rounded edge bends what is behind it, like a lens.
// Works on a copy of the wallpaper, because a page cannot read the desktop behind its window.
const Glass = (() => {
  const work = new OffscreenCanvas(1, 1), wg = work.getContext('2d', { willReadFrequently: true });
  const maps = new Map();

  // For every pixel near the edge: which pixel to show instead. Light bends inwards, most at the very edge.
  function lens(w, h, radius) {
    const id = `${w}|${h}|${radius}`;
    if (maps.has(id)) return maps.get(id);
    const r = Math.min(radius, w / 2, h / 2), rim = Math.min(26, w / 5, h / 5), pull = rim * 1.5, to = [], from = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cx = x + .5 - w / 2, cy = y + .5 - h / 2, qx = Math.abs(cx) - w / 2 + r, qy = Math.abs(cy) - h / 2 + r;
      const corner = qx > 0 && qy > 0, len = Math.hypot(qx, qy);
      const depth = corner ? r - len : r - Math.max(qx, qy);        // distance to the edge
      if (depth >= rim || depth < -1) continue;
      const nx = (corner ? qx / len : qx > qy ? 1 : 0) * Math.sign(cx), ny = (corner ? qy / len : qx > qy ? 0 : 1) * Math.sign(cy);
      const t = Math.max(0, depth) / rim, bend = pull * (1 - Math.sqrt(1 - (1 - t) ** 2));   // a round edge
      const sx = Math.round(Math.min(w - 1, Math.max(0, x - nx * bend))), sy = Math.round(Math.min(h - 1, Math.max(0, y - ny * bend)));
      to.push(y * w + x); from.push(sy * w + sx);
    }
    if (maps.size > 6) maps.clear();
    const map = [Uint32Array.from(to), Uint32Array.from(from)];
    maps.set(id, map);
    return map;
  }

  return {
    // behind(g): draws the wallpaper in the coordinates of the pane. Returns how bright it is: [darkest, brightest] 5%, 0-1.
    draw(canvas, w, h, radius, blur, behind) {
      w = Math.round(w); h = Math.round(h);
      work.width = w; work.height = h;
      wg.filter = `blur(${blur}px) saturate(1.35)`;
      behind(wg);
      const image = wg.getImageData(0, 0, w, h), px = new Uint32Array(image.data.buffer), src = px.slice(), [to, from] = lens(w, h, radius);
      for (let i = 0; i < to.length; i++) px[to[i]] = src[from[i]];
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').putImageData(image, 0, 0);
      const levels = [];
      for (let i = 0; i < px.length; i += 37) levels.push((.2126 * (px[i] & 255) + .7152 * (px[i] >> 8 & 255) + .0722 * (px[i] >> 16 & 255)) / 255);
      levels.sort((a, b) => a - b);
      return [levels[Math.floor(levels.length * .05)], levels[Math.floor(levels.length * .95)]];
    },
    // Dark or light glass, whichever stays clearer here, with just enough tint to keep the text readable
    adapt(look, [low, high], wasDark) {
      if (look.tint) {   // the user's own color stays, but never too thin to read on
        const [r, g, b] = [1, 3, 5].map(i => parseInt(look.tint.slice(i, i + 2), 16)), own = (.2126 * r + .7152 * g + .0722 * b) / 255;
        const least = Look.isDark(look) ? high <= .42 ? 0 : (high - .42) / Math.max(high - own, .001) : low >= .68 ? 0 : (.68 - low) / Math.max(own - low, .001);
        return { ...look, opacity: Math.max(look.opacity, Math.round(Math.min(1, least) * 100)) };
      }
      const need = { dark: high <= .42 ? 0 : (high - .42) / (high - .085), light: low >= .68 ? 0 : (.68 - low) / (1 - low) };
      const lead = wasDark === undefined ? 0 : wasDark ? .08 : -.08;       // no flicker between two equal choices
      const theme = look.theme !== 'auto' ? look.theme : need.dark <= need.light + lead ? 'dark' : 'light';
      return { ...look, theme, opacity: Math.max(look.opacity, Math.round(need[theme] * 100)) };
    }
  };
})();
