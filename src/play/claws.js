// Claw marks across the screen and blurred vision when an angel hits you
// (the slashes are DOM/SVG over the canvas, not WebGL). White angel: black
// slashes, 1.5 s, a 4 px blur. Red angel: bigger red slashes with black cores
// and edges, 2.2 s, a 6 px blur. The blur eases back to sharp over 1 s. It is
// drawn by the post chain's grade shader (options.shaderBlur(px) returns true
// when it took it). On Low (every phone), with no post chain, a dark vignette
// over the canvas stands in: only its opacity changes, which the compositor
// does for free, where a CSS blur on the full-screen WebGL canvas costs a
// full-viewport filter pass every frame of a melee.
// Fades and the blur are driven from the frame loop (update), so they still
// run when reduced motion turns CSS animation off; reduced motion halves the blur.
const SVG = 'http://www.w3.org/2000/svg';
export const CLAW = {
  white: { slashes: [3, 4], lifeMs: 1500, blurPx: 4, size: 46, fill: '#060606', edge: null, core: null },
  red: { slashes: [4, 4], lifeMs: 2200, blurPx: 6, size: 62, fill: '#9a0a14', edge: '#050505', core: '#050505' },
};
const MAX_SETS = 3;
const BLUR_MS = 1000;
const DIM_PER_PX = 0.09; // the vignette's opacity per px of blur it stands in for (6 px: 0.54)

// A tapered, slightly bowed slash across a 100x100 box: a lens between two curves.
function slashPath(y, w, bow, drop) {
  return `M8,${y} Q50,${y - w - bow} 92,${y + drop} Q50,${y + w - bow} 8,${y} Z`;
}

export function createClaws(layer, canvas, { reduced = () => false, random = Math.random, shaderBlur = () => false } = {}) {
  let sets = [];
  let blur = null; // { at, px }
  const dim = document.createElement('div');
  dim.className = 'claw-dim';
  Object.assign(dim.style, {
    position: 'absolute', inset: '0', opacity: '0', willChange: 'opacity',
    background: 'radial-gradient(ellipse at 50% 50%, #0000 18%, #000000d9 100%)',
  });
  layer.append(dim);
  let dimWas = '0'; // what the vignette's opacity was last set to
  const setBlur = (px) => {
    const o = !shaderBlur(px) && px > 0 ? Math.min(0.6, px * DIM_PER_PX).toFixed(2) : '0';
    if (o !== dimWas) dim.style.opacity = dimWas = o;
  };

  function hit(kind, now) {
    const k = CLAW[kind] ?? CLAW.white;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('class', `claw claw-${kind}`);
    const x = 22 + random() * 56;
    const y = 24 + random() * 52;
    const angle = -70 + random() * 140;
    Object.assign(svg.style, {
      left: `${x}%`, top: `${y}%`, width: `${k.size}vmin`, height: `${k.size}vmin`,
      transform: `translate(-50%, -50%) rotate(${angle.toFixed(1)}deg)`,
    });
    const n = k.slashes[0] + Math.floor(random() * (k.slashes[1] - k.slashes[0] + 1));
    const gap = 62 / n;
    for (let s = 0; s < n; s++) {
      const yy = 20 + gap * (s + 0.5) + (random() - 0.5) * 4;
      const w = (kind === 'red' ? 4.2 : 3) + random() * 1.4;
      const bow = 4 + random() * 5;
      const drop = (random() - 0.5) * 10;
      const outer = document.createElementNS(SVG, 'path');
      outer.setAttribute('d', slashPath(yy, w, bow, drop));
      outer.setAttribute('fill', k.fill);
      if (k.edge) { outer.setAttribute('stroke', k.edge); outer.setAttribute('stroke-width', '1.1'); }
      svg.append(outer);
      if (k.core) {
        const core = document.createElementNS(SVG, 'path');
        core.setAttribute('d', slashPath(yy, w * 0.35, bow, drop));
        core.setAttribute('fill', k.core);
        svg.append(core);
      }
    }
    layer.append(svg);
    sets.push({ el: svg, at: now, life: k.lifeMs });
    while (sets.length > MAX_SETS) sets.shift().el.remove(); // the oldest goes
    blur = { at: now, px: k.blurPx * (reduced() ? 0.5 : 1) };
    update(now);
  }

  function update(now) {
    sets = sets.filter((s) => {
      const t = (now - s.at) / s.life;
      if (t >= 1) { s.el.remove(); return false; }
      s.el.style.opacity = String(t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4);
      return true;
    });
    if (!blur) return;
    const t = (now - blur.at) / BLUR_MS;
    if (t >= 1) { setBlur(0); blur = null; return; }
    setBlur(blur.px * (1 - t) * (1 - t)); // eases back to sharp
  }

  function clear() {
    for (const s of sets) s.el.remove();
    sets = [];
    blur = null;
    setBlur(0);
  }

  // blurring: a hit's blur (or its stand-in) is on screen; auto quality doesn't judge those frames.
  return { hit, update, clear, get count() { return sets.length; }, get blurring() { return blur !== null; } };
}
