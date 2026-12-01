// Original generative poster art for events. No photos, no logos, no text.
// artFor(event) -> SVG data URI, deterministic per event (id, title, categories).
// Canvas is 800x600; keep the subject inside roughly x 180-620, y 160-440 so wide and square crops work.

// ---------------------------------------------------------------- helpers
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) { // mulberry32
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.n = (lo, hi) => lo + r() * (hi - lo);
  r.i = (lo, hi) => Math.floor(r.n(lo, hi + 1));
  r.pick = list => list[Math.floor(r() * list.length)];
  return r;
}
const f = n => Math.round(n * 10) / 10;
const many = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join('');
const attrs = o => Object.entries(o).map(([k, v]) => ` ${k}="${v}"`).join('');
const rect = (x, y, w, h, fill, o = {}) => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${attrs(o)}/>`;
const circ = (x, y, r, fill, o = {}) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${fill}"${attrs(o)}/>`;
const oval = (x, y, rx, ry, fill, o = {}) => `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${attrs(o)}/>`;
const path = (d, fill, o = {}) => `<path d="${d}" fill="${fill}"${attrs(o)}/>`;
const line = (d, stroke, width, o = {}) => path(d, 'none', { stroke, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...o });
const group = (transform, body, o = {}) => `<g transform="${transform}"${attrs(o)}>${body}</g>`;
const bg = fill => rect(0, 0, 800, 600, fill);

function lin(id, colors, x2 = 0, y2 = 1) {
  const stops = colors.map((c, i) => `<stop offset="${f(i / (colors.length - 1))}" stop-color="${c}"/>`).join('');
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops}</linearGradient></defs>`;
}
function glow(id, color, opacity = 0.8) {
  return `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>`;
}
// A rolling ridge line, closed down to the bottom of the canvas.
function ridge(r, y, amp, fill, steps = 6, o = {}) {
  const w = 800 / steps; let prev = y + r.n(-amp, amp), d = `M0 ${f(prev)}`;
  for (let i = 1; i <= steps; i++) {
    const next = y + r.n(-amp, amp);
    d += `C${f((i - 0.6) * w)} ${f(prev)} ${f((i - 0.4) * w)} ${f(next)} ${f(i * w)} ${f(next)}`;
    prev = next;
  }
  return path(d + 'V600H0Z', fill, o);
}
// Rounded, faceless figure standing on (x, y).
function person(x, y, h, color, skin = color) {
  const w = h * 0.34;
  return path(`M${f(x - w / 2)} ${f(y)}C${f(x - w / 2)} ${f(y - h * 0.5)} ${f(x - w * 0.42)} ${f(y - h * 0.72)} ${f(x)} ${f(y - h * 0.72)}S${f(x + w / 2)} ${f(y - h * 0.5)} ${f(x + w / 2)} ${f(y)}Z`, color)
    + circ(x, y - h * 0.84, h * 0.13, skin);
}
const bird = (x, y, s, color) => line(`M${f(x - s)} ${f(y)}q${f(s * 0.55)} ${f(-s * 0.6)} ${f(s)} 0q${f(s * 0.45)} ${f(-s * 0.6)} ${f(s)} 0`, color, 2.5);
// Round-crowned tree made of overlapping blobs.
function crown(r, x, y, size, colors, n = 14) {
  return many(n, () => {
    const a = r.n(0, Math.PI * 2), d = Math.sqrt(r()) * size;
    return circ(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.62, r.n(size * 0.22, size * 0.42), r.pick(colors));
  });
}
const speckle = (r, n, x, y, w, h, color, lo, hi, opacity = 1) =>
  `<g fill="${color}" opacity="${opacity}">${many(n, () => `<circle cx="${f(x + r() * w)}" cy="${f(y + r() * h)}" r="${f(r.n(lo, hi))}"/>`)}</g>`;
// Cheap paper grain: one small tile of dots, repeated.
function grain(r) {
  const dots = color => many(34, () => `<circle cx="${f(r() * 96)}" cy="${f(r() * 96)}" r="${f(r.n(0.4, 1.1))}" fill="${color}"/>`);
  return `<defs><pattern id="gr" width="96" height="96" patternUnits="userSpaceOnUse"><g opacity=".16">${dots('#fff')}</g><g opacity=".14">${dots('#1a0f0a')}</g></pattern></defs>` + bg('url(#gr)');
}
// A sagging string of warm bulbs.
function bulbs(r, x1, y1, x2, y2, sag, n) {
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2 + sag * 2;
  return line(`M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}`, '#2a1620', 2) + many(n, i => {
    const t = (i + 0.5) / n, u = 1 - t;
    const x = u * u * x1 + 2 * u * t * cx + t * t * x2, y = u * u * y1 + 2 * u * t * cy + t * t * y2;
    return circ(x, y + 9, 17, 'url(#bulb)') + circ(x, y + 8, r.n(4.5, 6), '#ffe9a8');
  });
}

// ---------------------------------------------------------------- scenes
const SCENES = {
  rooftop(r) {
    const sky = r.pick([
      ['#2c1c4a', '#7a2f5c', '#d9593d', '#ffb347', '#ffd98a'],
      ['#17284a', '#4d3567', '#b04a5a', '#f08a45', '#ffd27a'],
    ]);
    let s = lin('sky', sky) + glow('sun', '#ffe6a3') + glow('bulb', '#ffd36b', 0.75) + bg('url(#sky)');
    const sx = r.n(430, 520);
    s += circ(sx, 322, 170, 'url(#sun)') + circ(sx, 328, 66, '#ffe1a0');
    s += many(4, i => rect(r.n(60, 460), 170 + i * 34 + r.n(-8, 8), r.n(120, 300), r.n(4, 9), '#ffc08a', { rx: 4, opacity: 0.35 }));
    const city = (base, color, lit, lo, hi) => {
      let out = '', x = -10;
      while (x < 800) {
        const w = r.n(34, 74), h = r.n(lo, hi);
        out += rect(x, base - h, w, h + 200, color, { rx: r() > 0.7 ? 12 : 2 });
        if (r() > 0.75) out += rect(x + w / 2 - 1.5, base - h - 24, 3, 26, color);
        if (lit) out += many(r.i(2, 7), () => rect(x + 6 + r.i(0, Math.floor((w - 18) / 11)) * 11, base - h + 10 + r.i(0, Math.floor(h / 15)) * 13, 5, 7, '#ffd77d', { opacity: f(r.n(0.5, 0.95)) }));
        x += w + r.n(0, 10);
      }
      return out;
    };
    s += city(420, '#8c3a52', false, 40, 100) + city(458, '#401f3d', true, 40, 130);
    // one round tower on the skyline
    s += rect(268, 252, 42, 210, '#401f3d') + oval(289, 252, 33, 8, '#401f3d') + rect(276, 232, 26, 20, '#401f3d', { rx: 6 }) + many(8, i => rect(270, 266 + i * 18, 38, 3, '#ffd77d', { opacity: 0.4 }));
    // terrace and rail
    s += rect(0, 452, 800, 148, '#1f1222') + rect(0, 438, 800, 7, '#12090f') + many(21, i => rect(i * 40 + 8, 442, 4, 40, '#12090f'));
    // friends around a high table
    s += person(318, 530, 150, '#a43d1d', '#5a2e22') + person(486, 530, 160, '#163422', '#7a4531') + person(548, 534, 132, '#e0a23a', '#4a251c');
    s += oval(402, 468, 74, 12, '#f3e3c3') + rect(398, 470, 8, 80, '#c9ad83') + oval(402, 552, 34, 7, '#c9ad83');
    s += [366, 408, 440].map((x, i) => path(`M${x - 11} ${436 + i * 3}h22l-11 16Z`, i === 1 ? '#b6ff3c' : '#ff9a5c') + rect(x - 1.5, 450 + i * 3, 3, 15 - i * 3, '#fff4de') + rect(x - 8, 464, 16, 3, '#fff4de')).join('');
    s += bulbs(r, -20, 96, 430, 150, 48, 10) + bulbs(r, 360, 160, 820, 84, 46, 10) + bulbs(r, 60, 30, 760, 40, 52, 13);
    return s;
  },

  forest(r) {
    let s = lin('sky', ['#f7ecc8', '#cfe0b4', '#7fae8a']) + glow('light', '#fff6cf', 0.95) + bg('url(#sky)') + circ(430, 190, 230, 'url(#light)');
    const tones = ['#a9c9a0', '#7ca983', '#4f8466', '#2d6048'];
    tones.forEach((c, layer) => {
      const base = 330 + layer * 40;
      s += many(13 - layer * 2, () => {
        const x = r.n(-30, 830);
        if (layer >= 2 && x > 300 && x < 520) return '';
        const h = r.n(140, 230) + layer * 20;
        return rect(x - 3 - layer, base - h * 0.55, 6 + layer * 2, h * 0.7, c) + crown(r, x, base - h * 0.62, 38 + layer * 9, [c], 8);
      });
      s += ridge(r, base + 28, 12, c);
      if (layer < 3) s += rect(0, base - 6, 800, 40, '#f4f0d4', { opacity: 0.16 });
    });
    s += path('M-20 0H190L430 600H250Z', '#fff7d6', { opacity: 0.12 }) + path('M230 0H330L620 600H520Z', '#fff7d6', { opacity: 0.1 });
    s += path('M372 362C440 396 330 428 372 468S470 536 300 600H560C520 540 486 500 440 466S452 416 462 396S420 372 384 362Z', '#d99a63');
    s += person(398, 478, 86, '#a43d1d', '#4a2419') + person(436, 470, 76, '#ffba20', '#6b3a28');
    const trunk = (x, w) => path(`M${x} 600C${x + 8} 380 ${x - 4} 190 ${x + 4} -10H${x + w}C${x + w - 8} 220 ${x + w + 4} 420 ${x + w + 16} 600Z`, '#17362a');
    s += trunk(150, 34) + trunk(620, 42) + trunk(66, 22) + trunk(722, 18);
    s += crown(r, 90, 30, 170, ['#17362a', '#214a37', '#2d5c40'], 26) + crown(r, 700, 40, 180, ['#17362a', '#214a37', '#2d5c40'], 26);
    s += crown(r, 130, 590, 130, ['#102a20', '#1c4231'], 18) + crown(r, 690, 586, 150, ['#102a20', '#1c4231'], 20);
    s += speckle(r, 26, 220, 180, 360, 240, '#fffbe0', 1.2, 3, 0.8) + bird(330, 188, 14, '#2d5c40') + bird(372, 212, 10, '#2d5c40') + bird(478, 170, 8, '#2d5c40');
    return s;
  },

  ridge(r) {
    let s = lin('sky', ['#22305c', '#6a4a7c', '#cf6a63', '#ffa65a', '#ffe0a0']) + glow('sun', '#fff0b8') + bg('url(#sky)');
    s += speckle(r, 45, 0, 0, 800, 150, '#fff6df', 0.7, 1.7, 0.8);
    s += circ(452, 318, 190, 'url(#sun)') + circ(452, 318, 62, '#fff0bd');
    s += ridge(r, 340, 18, '#b86470', 5);
    // a run of rounded knuckle hills, with wind turbines on the shoulder
    s += [[556, 306], [606, 298], [655, 314]].map(([x, y]) => line(`M${x} ${y + 76}V${y}`, '#fbe8dc', 3) + group(`translate(${x} ${y}) rotate(${r.i(0, 110)})`, many(3, i => path('M0 0L-3.5 -9L0 -36L2 -8Z', '#fbe8dc', { transform: `rotate(${i * 120})` }))) + circ(x, y, 3, '#fbe8dc')).join('');
    s += path('M0 420C60 410 90 330 160 338S230 392 270 356S350 296 408 332S470 388 520 362S610 338 660 374S750 392 800 372V600H0Z', '#6d3f5c');
    s += ridge(r, 428, 20, '#3f4a4a', 5) + rect(0, 384, 800, 20, '#ffd7a8', { opacity: 0.18 });
    s += path('M0 462C150 440 230 380 340 386C450 392 540 466 800 442V600H0Z', '#25402f');
    s += line('M440 600C380 530 500 500 430 456S390 404 340 388', '#e8a96b', 7, { opacity: 0.85, 'stroke-dasharray': '1 13' });
    s += [[286, 400, 40], [322, 391, 46], [357, 390, 42]].map(([x, y, h]) => person(x, y, h, '#122219') + line(`M${x + 9} ${y - h * 0.4}L${x + 17} ${y}`, '#122219', 2.5)).join('') + circ(364, 355, 3.5, '#b6ff3c');
    s += ridge(r, 548, 24, '#16291e', 4);
    s += many(90, () => { const x = r.n(0, 800), y = r.n(522, 600); return line(`M${f(x)} ${f(y)}q${f(r.n(-3, 8))} -12 ${f(r.n(-6, 12))} -${f(r.n(16, 30))}`, r.pick(['#8c8a3c', '#bd8f3e', '#3d6038']), 2); });
    return s + bird(300, 208, 13, '#2b2347') + bird(332, 228, 9, '#2b2347');
  },

  vinyl(r) {
    const [wall, sleeve, label] = r.pick([['#a43d1d', '#ecd7ad', '#b6ff3c'], ['#1d4a3c', '#e4764a', '#ffba20'], ['#33244d', '#f0b44c', '#ff7a59']]);
    let s = bg(wall) + glow('lamp', '#ffd9a0', 0.55) + circ(220, 80, 430, 'url(#lamp)');
    s += group('rotate(-9 300 300)', rect(150, 150, 292, 292, sleeve, { rx: 6 }) + circ(250, 262, 78, wall, { opacity: 0.9 }) + path('M150 442V356C220 300 292 430 442 318V442Z', '#163422') + circ(366, 210, 27, '#a43d1d'));
    s += circ(447, 316, 178, '#000', { opacity: 0.25 }) + circ(436, 300, 178, '#151114');
    s += many(18, i => circ(436, 300, 72 + i * 5.8, 'none', { stroke: i % 5 === 4 ? '#4c424c' : '#2c252c', 'stroke-width': 1.3 }));
    s += line('M303 236A148 148 0 0 1 390 160', '#fff', 20, { opacity: 0.09 }) + line('M569 364A148 148 0 0 1 482 440', '#fff', 20, { opacity: 0.09 });
    s += circ(436, 300, 60, label) + path('M436 240A60 60 0 0 1 496 300H436Z', '#fff', { opacity: 0.22 }) + circ(436, 300, 38, 'none', { stroke: '#163422', 'stroke-width': 2 }) + circ(436, 300, 6, '#f6efe2');
    s += circ(636, 168, 34, '#2a2226') + circ(636, 168, 17, '#c9c3ba') + line('M636 168C648 262 630 316 570 362', '#dcd6cc', 9) + group('translate(566 365) rotate(52)', rect(-14, -10, 30, 22, '#f6efe2', { rx: 5 }));
    s += rect(0, 508, 800, 92, '#6b3a22') + rect(0, 508, 800, 8, '#8d5230') + many(24, i => rect(i * 36 + r.n(0, 8), 524, r.n(12, 26), 76, r.pick(['#ecd7ad', '#163422', '#e4764a', '#ffba20', '#2b1d22']), { rx: 2 }));
    return s;
  },

  pottery(r) {
    let s = lin('wall', ['#f4dcc0', '#e5b48f']) + bg('url(#wall)') + path('M80 0H300L560 460H260Z', '#fff2dc', { opacity: 0.4 });
    const clay = ['#a43d1d', '#c8683f', '#e6c39a', '#2f5b49', '#7c3522', '#f3e6cf'];
    const pot = (x, y, w, h, c) => path(`M${f(x - w * 0.28)} ${f(y - h)}H${f(x + w * 0.28)}C${f(x + w * 0.2)} ${f(y - h * 0.78)} ${f(x + w * 0.62)} ${f(y - h * 0.66)} ${f(x + w * 0.5)} ${f(y - h * 0.34)}S${f(x + w * 0.34)} ${f(y)} ${f(x + w * 0.24)} ${f(y)}H${f(x - w * 0.24)}C${f(x - w * 0.34)} ${f(y)} ${f(x - w * 0.5)} ${f(y - h * 0.1)} ${f(x - w * 0.5)} ${f(y - h * 0.34)}S${f(x - w * 0.2)} ${f(y - h * 0.78)} ${f(x - w * 0.28)} ${f(y - h)}Z`, c);
    [176, 276].forEach(y => {
      let x = r.n(30, 70);
      while (x < 760) {
        const w = r.n(34, 70);
        if (x < 290 || x > 510 || y < 200) s += pot(x + w / 2, y, w, r.n(28, 70), r.pick(clay));
        x += w + r.n(18, 44);
      }
      s += rect(0, y, 800, 11, '#8a5232') + rect(0, y + 11, 800, 8, '#000', { opacity: 0.1 });
    });
    // wheel, vessel and shaping hands
    s += rect(0, 478, 800, 122, '#7a4a30') + oval(400, 480, 190, 36, '#4a2c20') + oval(400, 466, 168, 30, '#cfc4b4') + oval(400, 460, 150, 25, '#a99c8c');
    s += pot(400, 462, 214, 214, '#b9532f') + oval(400, 248, 62, 13, '#e08a5c') + oval(400, 249, 46, 8, '#6b2716');
    s += line('M316 354Q400 378 486 354', '#e08a5c', 6, { opacity: 0.8 }) + line('M308 394Q400 420 493 394', '#8e3a20', 5, { opacity: 0.7 }) + line('M330 316Q400 334 470 316', '#8e3a20', 3, { opacity: 0.6 });
    s += line('M322 300Q300 350 318 400', '#fff0e0', 11, { opacity: 0.25 });
    const hand = '#6d3b29';
    s += line('M110 520Q220 400 296 372', hand, 52) + line('M296 372q20 -22 40 -18M296 382q26 -6 44 6M292 394q24 4 36 18', hand, 17);
    s += line('M692 520Q580 396 506 362', '#8a5036', 52) + line('M506 362q-20 -22 -40 -18M506 374q-26 -8 -44 4M510 386q-22 4 -36 16', '#8a5036', 17);
    s += line('M116 516L196 440', '#163422', 66) + line('M686 516L606 436', '#e8b13e', 66);
    s += speckle(r, 70, 220, 440, 360, 120, '#c8683f', 1, 3.5, 0.8);
    return s + pot(150, 556, 78, 68, '#f3e6cf') + pot(668, 566, 90, 84, '#2f5b49');
  },

  table(r, text) {
    const night = /supper|dinner|night|chef|candle/.test(text);
    let s = bg(night ? '#171b36' : '#3f6b45');
    s += night ? speckle(r, 80, 0, 0, 800, 600, '#ffd58a', 0.8, 2.6, 0.6)
      : speckle(r, 260, 0, 0, 800, 600, '#2e5436', 3, 11, 0.8) + speckle(r, 90, 0, 0, 800, 600, '#739a55', 2, 5, 0.7);
    s += glow('candle', '#ffc46b', 0.7);
    const cloth = night ? '#f1e4cd' : '#fbf4e4';
    const food = ['#a43d1d', '#e8a22d', '#6f9a3c', '#d9603b', '#7a2f43', '#f2cc5c'];
    const chairs = night ? ['#a43d1d', '#8f6a45'] : ['#a43d1d', '#e0a23a', '#16342a'];
    s += group('rotate(-7 400 300)',
      many(5, i => [158, 442].map((y, side) => {
        const x = 158 + i * 121 + side * 14, dir = side ? 1 : -1;
        return rect(x - 34, y + dir * 20 - 30, 68, 60, r.pick(chairs), { rx: 22 }) + oval(x, y + dir * 28, 38, 27, r.pick(['#163422', '#c8683f', '#e8b13e', '#7a3550', '#2f6f73'])) + circ(x, y + dir * 20, 22, r.pick(['#4a2419', '#7a4531', '#a66a48', '#2f1710']));
      }).join(''))
      + rect(78, 204, 644, 204, '#000', { rx: 18, opacity: 0.25 }) + rect(72, 192, 656, 204, cloth, { rx: 18 })
      + rect(72, 271, 656, 46, night ? '#7a2f43' : '#c8683f') + line('M84 278H716M84 310H716', '#f6d58b', 2, { 'stroke-dasharray': '2 8' })
      + many(5, i => [228, 360].map((y, side) => {
        const x = 158 + i * 121 + side * 14;
        return circ(x, y, 29, '#fffdf7', { stroke: '#d9c7a4', 'stroke-width': 2 }) + circ(x, y, 18, 'none', { stroke: '#e5d8bc', 'stroke-width': 1.5 })
          + many(r.i(3, 7), () => circ(x + r.n(-11, 11), y + r.n(-11, 11), r.n(4, 9), r.pick(food)))
          + line(`M${x - 39} ${y - 14}v28M${x + 39} ${y - 14}v28`, '#a8a095', 3)
          + circ(x + 38, y + (side ? -30 : 30), 11, r.pick(['#8c1f35', '#e8a22d', '#cfe3d6']), { stroke: '#fff', 'stroke-width': 3 });
      }).join(''))
      + [214, 338, 462, 586].map((x, i) => i % 2
        ? circ(x, 294, 46, 'url(#candle)') + circ(x, 294, 9, '#fff6df') + circ(x, 294, 4, '#ff9d3c')
        : circ(x, 294, 36, '#fffaf0') + circ(x, 294, 28, r.pick(['#e8a22d', '#a43d1d', '#6f9a3c'])) + many(16, () => circ(x + r.n(-19, 19), 294 + r.n(-19, 19), r.n(3, 7), r.pick(food)))).join('')
      + many(26, () => oval(r.n(100, 700), r.n(278, 310), 8, 3.5, r.pick(['#5d8a3e', '#8a6fc0', '#6c9a48'])))
    );
    if (night) s += bulbs(r, -20, 40, 400, 58, 28, 9).replace(/#2a1620/g, '#6d6a8c') + bulbs(r, 400, 58, 820, 30, 30, 9) + glow('bulb', '#ffd36b', 0.7);
    else s += crown(r, 30, 20, 130, ['#8a6fc0', '#a48ad6', '#6f56a8'], 24) + speckle(r, 30, 40, 60, 680, 480, '#b39be0', 2.5, 5.5, 0.9);
    return s;
  },

  market(r) {
    let s = lin('sky', ['#9fd4d6', '#e9efd2', '#ffe3b0']) + bg('url(#sky)') + circ(640, 120, 48, '#fff3c4');
    s += crown(r, 130, 220, 130, ['#8a6fc0', '#a48ad6', '#7257ad'], 30) + crown(r, 690, 232, 112, ['#3f7050', '#568a5c'], 24);
    s += rect(0, 440, 800, 160, '#d98d5b') + ridge(r, 440, 4, '#d98d5b', 4);
    const stall = (x, y, w, a, b) => {
      let out = rect(x + 10, y, 7, 190, '#5b3525') + rect(x + w - 17, y, 7, 190, '#5b3525') + rect(x + 16, y + 20, w - 32, 80, '#3a2119', { opacity: 0.28 });
      out += person(x + w * r.n(0.36, 0.64), y + 150, 108, r.pick(['#163422', '#ffba20', '#2f6f73', '#7a2f43']), r.pick(['#4a2419', '#7a4531', '#a66a48']));
      const sw = w / 6;
      out += many(6, i => path(`M${f(x + i * sw)} ${y}L${f(x + i * sw - 12 + i * 4)} ${y - 44}H${f(x + (i + 1) * sw - 12 + (i + 1) * 4)}L${f(x + (i + 1) * sw)} ${y}Z`, i % 2 ? b : a) + path(`M${f(x + i * sw)} ${y}a${f(sw / 2)} ${f(sw / 2.4)} 0 0 0 ${f(sw)} 0Z`, i % 2 ? b : a));
      out += rect(x, y + 116, w, 80, '#8a5232', { rx: 4 }) + rect(x, y + 116, w, 9, '#a9683f');
      out += many(3, c => {
        const cx = x + 12 + c * ((w - 24) / 3), col = r.pick(['#e8762d', '#c9341f', '#8fb339', '#f2c233', '#7a2f63']);
        return many(11, () => circ(cx + r.n(6, (w - 24) / 3 - 8), y + 138 + r.n(-6, 8), r.n(7, 10), col)) + rect(cx, y + 142, (w - 24) / 3 - 4, 38, '#c99560', { rx: 3 }) + line(`M${f(cx)} ${y + 160}h${f((w - 24) / 3 - 4)}`, '#8a5232', 2);
      });
      return out;
    };
    s += stall(36, 290, 190, '#163422', '#f6ecd6') + stall(574, 296, 196, '#2f6f73', '#f6ecd6') + stall(270, 272, 262, '#a43d1d', '#fbe6c2');
    const bunting = (y, sag) => line(`M-10 ${y}Q400 ${y + sag * 2} 810 ${y - 10}`, '#4a2c20', 1.5) + many(19, i => { const t = (i + 0.5) / 19, py = (1 - t) * (1 - t) * y + 2 * (1 - t) * t * (y + sag * 2) + t * t * (y - 10); return path(`M${f(t * 820 - 22)} ${f(py)}h24l-12 27Z`, ['#a43d1d', '#ffba20', '#163422', '#b6ff3c', '#7257ad'][i % 5]); });
    s += bunting(112, 44) + bunting(62, 30);
    s += person(250, 556, 118, '#7257ad', '#5a2e22') + person(296, 558, 70, '#ffba20', '#5a2e22') + person(548, 566, 130, '#163422', '#8a5238');
    return s + speckle(r, 60, 0, 480, 800, 120, '#a48ad6', 1.5, 4, 0.9);
  },

  mural(r) {
    const colors = ['#a43d1d', '#ffba20', '#163422', '#2f7f86', '#e86f51', '#f4e3c1', '#5b3a78'];
    let s = bg('#a9d6dc') + rect(0, 96, 800, 400, '#f0d9ab');
    // geometric painted blocks
    for (let gx = 0; gx < 8; gx++) for (let gy = 0; gy < 4; gy++) {
      const x = gx * 100, y = 96 + gy * 100, c = r.pick(colors), c2 = r.pick(colors.filter(v => v !== c));
      s += rect(x, y, 100, 100, c);
      s += [() => path(`M${x} ${y}a100 100 0 0 1 100 100H${x}Z`, c2), () => path(`M${x} ${y + 100}L${x + 100} ${y}V${y + 100}Z`, c2), () => circ(x + 50, y + 50, 34, c2), () => many(3, i => path(`M${x} ${y + 12 + i * 32}l25 -12l25 12l25 -12l25 12v14l-25 -12l-25 12l-25 -12l-25 12Z`, c2)), () => path(`M${x} ${y + 100}a50 50 0 0 1 100 0Z`, c2)][r.i(0, 4)]();
    }
    // painted portrait in profile with a sunburst
    s += circ(404, 292, 156, '#f4e3c1') + many(24, i => path('M404 292L394 146H414Z', i % 2 ? '#ffba20' : '#e86f51', { transform: `rotate(${i * 15} 404 292)` })) + circ(404, 292, 120, '#163422');
    s += path('M352 412C358 382 372 372 366 350C342 332 338 282 356 250C374 214 428 200 456 232C472 250 470 262 470 276L488 308Q490 316 474 318C476 328 470 332 464 335Q472 344 460 350C460 368 446 374 424 368C420 384 428 400 440 412Z', '#7a3a24');
    s += path('M350 306C318 262 336 196 392 184C440 168 496 204 478 252C450 226 416 232 404 252C386 270 398 296 378 318Z', '#b6ff3c') + line('M360 262Q392 206 466 214', '#163422', 6) + line('M434 282q12 -7 22 0', '#1d0f0a', 4.5) + circ(386, 316, 11, 'none', { stroke: '#ffba20', 'stroke-width': 5 });
    s += rect(0, 88, 800, 12, '#7c4a33') + rect(0, 496, 800, 104, '#b9734a') + line('M0 498H800', '#6b3a28', 5);
    // painter on a ladder, tins on the ground
    s += line('M602 540L636 296M660 540L650 296', '#5b3525', 7) + many(6, i => line(`M${f(607 + i * 6)} ${500 - i * 36}H${f(658 - i * 1.5)}`, '#5b3525', 5));
    s += person(646, 404, 100, '#fbf4e4', '#4a2419') + line('M634 354L590 318', '#4a2419', 9) + line('M590 318l-14 -12', '#b6ff3c', 12);
    s += [['#a43d1d', 150], ['#ffba20', 190], ['#2f7f86', 232]].map(([c, x]) => rect(x, 514, 30, 34, '#d8d2c6', { rx: 3 }) + oval(x + 15, 514, 15, 5, c) + path(`M${x + 6} 516h9v18q-4 8 -9 0Z`, c)).join('');
    return s + person(300, 556, 112, '#163422', '#6b3a28') + person(346, 560, 98, '#a43d1d', '#8a5238');
  },

  coffee(r) {
    const top = r.pick([['#c98a58', '#b87848'], ['#2f5b49', '#285041'], ['#b9543a', '#a94a32']]);
    let s = bg(top[0]) + many(9, i => rect(0, i * 70 + r.n(0, 20), 800, r.n(2, 5), top[1]));
    s += many(4, i => path(`M${i * 150 - 60} 0H${i * 150 + 20}L${i * 150 + 340} 600H${i * 150 + 260}Z`, '#fff0cf', { opacity: 0.13 }));
    const cup = (x, y, R, saucer, angle) => circ(x + 12, y + 16, R * 1.42, '#000', { opacity: 0.18 }) + circ(x, y, R * 1.42, saucer) + circ(x, y, R * 1.1, '#000', { opacity: 0.07 })
      + group(`rotate(${angle} ${x} ${y})`, line(`M${x + R * 0.9} ${y - R * 0.25}q${R * 0.62} ${R * 0.25} 0 ${R * 0.5}`, '#fbf6ea', R * 0.2)) + circ(x, y, R, '#fbf6ea') + circ(x, y, R * 0.82, '#6a3418') + circ(x, y, R * 0.72, '#a4602c')
      + group(`rotate(${angle - 40} ${x} ${y})`, path(`M${x} ${y + R * 0.5}C${x - R * 0.75} ${y + R * 0.06} ${x - R * 0.46} ${y - R * 0.58} ${x} ${y - R * 0.22}C${x + R * 0.46} ${y - R * 0.58} ${x + R * 0.75} ${y + R * 0.06} ${x} ${y + R * 0.5}Z`, '#f3dcb6') + line(`M${x} ${y - R * 0.4}V${y + R * 0.58}`, '#a4602c', R * 0.045));
    s += group('rotate(-12 480 340)', rect(404, 218, 190, 244, '#000', { rx: 8, opacity: 0.18 }) + rect(394, 206, 190, 244, '#fbf4e4', { rx: 8 }) + many(9, i => line(`M416 ${244 + i * 22}h${f(r.n(70, 146))}`, '#c9b893', 3)) + circ(540, 410, 20, 'none', { stroke: '#a43d1d', 'stroke-width': 3 }));
    s += group('rotate(34 560 330)', rect(552, 232, 15, 190, '#163422', { rx: 7 }) + path('M552 420h15l-7.500 22Z', '#e8b13e'));
    s += cup(318, 250, 84, '#a43d1d', -18) + cup(516, 410, 64, '#ffba20', 150) + cup(580, 156, 48, '#163422', 60);
    s += circ(262, 432, 66, '#f6ecd6') + path('M214 436C222 390 296 388 308 428C290 414 280 448 262 436S230 428 214 436Z', '#d99440') + speckle(r, 26, 230, 410, 70, 60, '#8a5226', 1, 2.6);
    s += crown(r, 70, 90, 110, ['#3d6b43', '#5b8a4c', '#2c5236'], 20) + crown(r, 752, 530, 96, ['#3d6b43', '#5b8a4c'], 16);
    return s + speckle(r, 16, 150, 110, 520, 400, '#4a2412', 2.5, 5, 0.8);
  },

  dance(r) {
    const back = r.pick([['#3b1230', '#8e2341'], ['#122b3b', '#235a66'], ['#2a1547', '#6c2a6b']]);
    let s = lin('room', back) + glow('spot', '#ffcf7a', 0.6) + bg('url(#room)') + circ(400, 250, 300, 'url(#spot)');
    s += path('M320 -20H368L560 520H190Z', '#ffe3a8', { opacity: 0.14 }) + path('M462 -20H506L640 520H300Z', '#ff8a6a', { opacity: 0.14 });
    s += many(13, i => line(`M400 466L${-300 + i * 117} 600`, '#fff', 1.5, { opacity: 0.16 })) + oval(400, 506, 300, 62, '#ffba20', { opacity: 0.25 }) + oval(400, 506, 210, 40, '#ffd88a', { opacity: 0.25 });
    // motion arcs
    s += [[190, '#b6ff3c'], [214, '#ffba20'], [240, '#ff7a59']].map(([R, c], i) => line(`M${400 - R} ${330 + i * 12}C${400 - R} ${150 + i * 10} ${400 + R * 0.5} ${120 - i * 14} ${400 + R * 0.86} ${232 - i * 8}`, c, 4, { opacity: 0.85, 'stroke-dasharray': `${130 + i * 70} 16 24 16` })).join('');
    // two dancers, hands joined
    s += line('M322 408L304 500M344 408L372 498', '#2a130e', 17) + path('M300 296Q328 270 360 292L356 416H306Z', '#f4e3c1') + circ(334, 246, 28, '#5a2e22');
    s += line('M352 306Q392 292 404 216', '#5a2e22', 13) + line('M308 306Q270 352 298 380', '#5a2e22', 13);
    s += line('M472 422L454 500M492 420L524 496', '#8a5036', 14) + path('M452 292Q476 270 500 290L490 360C546 388 574 440 590 460C540 430 520 490 478 458C438 488 410 440 372 452C412 420 428 380 462 360Z', '#ff6a45') + path('M470 360C486 396 484 432 478 458C510 438 508 396 486 360Z', '#c73f2a');
    s += circ(474, 248, 26, '#8a5036') + path('M450 244C452 206 506 206 504 248C520 262 532 292 520 314C508 286 494 276 492 252Z', '#1d0f12') + line('M456 304Q418 276 404 216', '#8a5036', 12) + line('M496 304Q544 318 560 262', '#8a5036', 12);
    return s + speckle(r, 70, 80, 40, 640, 400, '#ffe9b8', 1, 3.6, 0.75);
  },

  club(r) {
    let s = lin('room', ['#0f0b24', '#2a1244', '#5a1b4a']) + glow('ball', '#cdb8ff', 0.65) + glow('floor', '#ff7a59', 0.65) + bg('url(#room)');
    const beams = ['#ff5f6d', '#ffba20', '#38d6c4', '#b6ff3c', '#9b6bff'];
    s += many(7, () => { const x = r.n(-80, 880); return path(`M400 150L${f(x)} 600H${f(x + r.n(50, 110))}Z`, r.pick(beams), { opacity: 0.17 }); });
    s += oval(400, 480, 360, 150, 'url(#floor)') + circ(400, 190, 130, 'url(#ball)') + line('M400 0V130', '#8c84b0', 3) + circ(400, 190, 64, '#6a639a');
    for (let gy = -3; gy <= 3; gy++) { const w = Math.sqrt(64 * 64 - (gy * 17) ** 2); for (let x = -w + 4; x < w - 8; x += 15) s += rect(400 + x, 190 + gy * 17 - 6, 11, 11, r.pick(['#fff', '#d8ceff', '#a99be0', '#8e84c4', '#ffd9c2']), { rx: 2 }); }
    s += speckle(r, 90, 0, 0, 800, 460, '#e9dcff', 1, 3.8, 0.7);
    [104, 616].forEach(x => { s += rect(x, 300, 80, 200, '#09060f', { rx: 8 }) + circ(x + 40, 344, 19, '#2b2140') + circ(x + 40, 430, 31, '#2b2140') + circ(x + 40, 430, 12, '#6a5890'); });
    const crowd = (base, n, color, lo, hi) => many(n, i => {
      const x = (i + 0.5) * (800 / n) + r.n(-24, 24), h = r.n(lo, hi);
      return (r() > 0.6 ? line(`M${f(x + 12)} ${f(base - h * 0.55)}L${f(x + r.n(24, 44))} ${f(base - h * 1.1)}`, color, 10) : '') + person(x, base, h, color);
    });
    return s + crowd(496, 11, '#7b2d63', 90, 130) + crowd(540, 9, '#421a49', 120, 160) + crowd(630, 7, '#12081c', 170, 220);
  },

  tea(r) {
    let s = lin('sky', ['#b9d9dc', '#e4ecda', '#fbf0d3']) + bg('url(#sky)') + circ(560, 146, 44, '#fff6d2');
    s += ridge(r, 250, 24, '#9fbfb4', 5) + ridge(r, 286, 18, '#6f9f87', 5) + rect(0, 262, 800, 26, '#f4f1df', { opacity: 0.45 });
    const field = (y, tilt, fill, bush) => {
      let out = path(`M-10 ${y}C200 ${y - 60} 420 ${y + tilt} 810 ${y - 20}V600H-10Z`, fill);
      out += many(5, i => line(`M-10 ${y + 18 + i * (22 + i * 3)}C220 ${y - 40 + i * 34} 430 ${y + tilt + 10 + i * 20} 810 ${y + i * (24 + i * 2)}`, bush, 9 + i * 2, { 'stroke-dasharray': `0.1 ${11 + i * 2}` }));
      return out;
    };
    s += field(326, 34, '#3f7d4a', '#68a653') + field(396, -40, '#2c6540', '#579a49');
    s += path('M470 322C420 356 560 392 460 432S250 480 300 600H470C430 520 560 490 574 440S480 364 486 322Z', '#c86a3f');
    // shade tree and a rider
    s += rect(212, 262, 9, 82, '#5b3a28') + crown(r, 216, 250, 62, ['#25533a', '#336a45', '#1d4430'], 20);
    const bike = (x, y, c) => circ(x - 34, y, 25, 'none', { stroke: '#1c2620', 'stroke-width': 5 }) + circ(x + 34, y, 25, 'none', { stroke: '#1c2620', 'stroke-width': 5 })
      + line(`M${x - 34} ${y}L${x - 12} ${y - 32}H${x + 22}L${x + 2} ${y}H${x - 34}M${x - 12} ${y - 32}L${x + 2} ${y}M${x + 34} ${y}L${x + 20} ${y - 40}h12M${x - 20} ${y - 40}h16`, c, 5)
      + line(`M${x - 10} ${y - 44}L${x + 8} ${y - 82}`, c, 17) + line(`M${x + 6} ${y - 74}L${x + 24} ${y - 44}`, '#6b3a28', 7) + line(`M${x - 10} ${y - 44}L${x + 10} ${y - 24}L${x + 2} ${y}`, '#1c2620', 8) + circ(x + 18, y - 98, 13, '#6b3a28') + path(`M${x + 4} ${y - 102}q14 -22 30 -2Z`, '#b6ff3c');
    s += group('translate(105 119) scale(.7)', bike(350, 396, '#ffba20')) + bike(436, 436, '#a43d1d');
    s += crown(r, 70, 590, 130, ['#1e4a30', '#2f6a3c', '#5b9a46'], 34) + crown(r, 736, 596, 140, ['#1e4a30', '#2f6a3c', '#5b9a46'], 34);
    return s + bird(330, 180, 11, '#4d7368') + bird(362, 198, 8, '#4d7368');
  },

  gallery(r) {
    let s = lin('wall', ['#2a3f37', '#3c564b']) + glow('pool', '#ffe9bd', 0.42) + bg('url(#wall)') + rect(0, 462, 800, 138, '#a8754f') + many(9, i => line(`M${i * 100} 462L${i * 150 - 200} 600`, '#8c5d3d', 2)) + rect(0, 454, 800, 8, '#1b2b25');
    const art = (x, y, w, h, kind) => {
      const pal = ['#a43d1d', '#ffba20', '#163422', '#2f7f86', '#e86f51', '#5b3a78'];
      const g = r.pick(['#f4e6c9', '#efd2bd', '#dfe6d2']), a = r.pick(pal), b = r.pick(pal.filter(c => c !== a));
      let inner = rect(x, y, w, h, g);
      if (kind === 0) inner += circ(x + w * 0.5, y + h * 0.4, w * 0.27, a) + path(`M${x} ${y + h}V${y + h * 0.68}Q${x + w * 0.5} ${y + h * 0.46} ${x + w} ${y + h * 0.74}V${y + h}Z`, b);
      else if (kind === 1) inner += path(`M${x + w * 0.12} ${y + h * 0.86}L${x + w * 0.46} ${y + h * 0.14}L${x + w * 0.8} ${y + h * 0.86}Z`, a) + circ(x + w * 0.68, y + h * 0.32, w * 0.16, b) + line(`M${x + w * 0.14} ${y + h * 0.6}H${x + w * 0.88}`, '#171d1a', 3);
      else inner += many(4, i => rect(x + w * 0.1, y + h * (0.1 + i * 0.21), w * r.n(0.4, 0.8), h * 0.15, r.pick(pal), { rx: 4 }));
      return oval(x + w / 2, y + h / 2, w * 0.98, h * 0.84, 'url(#pool)') + rect(x - 8, y - 2, w + 20, h + 20, '#000', { opacity: 0.2 }) + rect(x - 10, y - 10, w + 20, h + 20, '#1c130d') + inner + path(`M${x + w / 2 - 22} 30h44l-6 14h-32Z`, '#15211c');
    };
    s += rect(0, 28, 800, 5, '#15211c') + art(112, 204, 130, 170, 2) + art(298, 168, 204, 238, 0) + art(560, 196, 136, 178, 1);
    s += rect(500, 486, 190, 18, '#2a1a10', { rx: 6 }) + rect(516, 504, 9, 40, '#2a1a10') + rect(666, 504, 9, 40, '#2a1a10');
    return s + oval(276, 556, 60, 10, '#000', { opacity: 0.28 }) + person(276, 554, 178, '#a43d1d', '#4a2419') + path('M252 428q10 -34 34 -24q26 2 20 28Z', '#180e0b');
  },

  yoga(r) {
    let s = lin('sky', ['#bfe0da', '#f3ecce', '#ffd9a8']) + glow('sun', '#fff4c8') + bg('url(#sky)') + circ(400, 250, 180, 'url(#sun)') + circ(400, 250, 72, '#fff2c2');
    s += ridge(r, 330, 20, '#9dbd92', 5) + ridge(r, 368, 14, '#6f9d68', 5) + ridge(r, 408, 8, '#517f4c', 4);
    // spreading shade tree
    s += path('M132 448C150 380 144 330 112 270L132 262C160 300 164 320 166 332C176 300 196 280 224 262L236 276C196 316 176 360 180 448Z', '#4f3324') + crown(r, 150, 206, 138, ['#8a6fc0', '#a48ad6', '#7257ad', '#bda8e4'], 46) + speckle(r, 50, 40, 300, 240, 260, '#a48ad6', 2, 5, 0.9);
    const sitter = (x, y, k, body, skin, mat) => group(`translate(${x} ${y}) scale(${k})`,
      path('M-112 34L-84 -2H84L112 34Z', mat) + path('M-86 20C-74 -14 -34 -16 0 -6C34 -16 74 -14 86 20C52 36 20 22 0 22S-52 36 -86 20Z', '#163422')
      + path('M-30 -6C-34 -58 -22 -88 0 -88S34 -58 30 -6Z', body) + line('M-22 -66Q-52 -34 -60 2M22 -66Q52 -34 60 2', skin, 11) + circ(0, -112, 21, skin) + circ(0, -136, 11, '#1d0f0a'));
    s += sitter(268, 448, 0.66, '#ffba20', '#7a4531', '#e86f51') + sitter(574, 452, 0.7, '#2f7f86', '#a66a48', '#ffba20') + sitter(412, 492, 1.12, '#a43d1d', '#5a2e22', '#f4e3c1');
    s += circ(412, 306, 58, 'none', { stroke: '#fff7d8', 'stroke-width': 2.5, 'stroke-dasharray': '2 10', 'stroke-linecap': 'round' });
    s += many(70, () => { const x = r.n(0, 800), y = r.n(520, 604); return line(`M${f(x)} ${f(y)}q${f(r.n(-6, 6))} -10 ${f(r.n(-9, 9))} -${f(r.n(14, 26))}`, r.pick(['#35613a', '#749c4c']), 2.5); });
    return s + bird(550, 166, 12, '#517f6a') + bird(584, 190, 8, '#517f6a');
  },

  mic(r) {
    let s = lin('room', ['#1d1020', '#4a1c28', '#7c2d1f']) + glow('spot', '#ffd58a', 0.7) + bg('url(#room)');
    s += many(10, i => path(`M${i * 90 - 30} 0q40 300 -6 600h46q34 -300 6 -600Z`, '#000', { opacity: 0.16 }));
    s += path('M356 -20H444L640 520H160Z', '#ffe0a0', { opacity: 0.15 }) + circ(400, 250, 220, 'url(#spot)');
    s += [112, 146, 182].map((R, i) => line(`M${400 - R * 0.8} ${248 - R * 0.58}Q${400 - R * 1.25} 248 ${400 - R * 0.8} ${248 + R * 0.58}M${400 + R * 0.8} ${248 - R * 0.58}Q${400 + R * 1.25} 248 ${400 + R * 0.8} ${248 + R * 0.58}`, ['#b6ff3c', '#ffba20', '#e86f51'][i], 5, { opacity: 0.9 - i * 0.2 })).join('');
    s += rect(393, 340, 14, 190, '#d9cbb4') + oval(400, 532, 76, 14, '#0f0809') + path('M376 318h48l-10 60h-28Z', '#2b2124') + line('M344 252C344 346 456 346 456 252', '#d9cbb4', 10);
    s += rect(354, 160, 92, 164, '#e9dfcc', { rx: 46 }) + many(7, i => line(`M358 ${194 + i * 17}H442`, '#6d5f52', 3.5)) + many(3, i => line(`M${378 + i * 22} 168V316`, '#6d5f52', 2.5)) + rect(354, 244, 92, 12, '#a43d1d') + line('M372 190q4 -18 22 -22', '#fff', 7, { opacity: 0.7 });
    s += many(10, i => { const x = (i + 0.5) * 82 + r.n(-18, 18); return person(x, 640, x > 300 && x < 500 ? 92 : r.n(130, 180), '#140a10'); });
    return s + speckle(r, 55, 200, 40, 400, 400, '#ffe7b0', 1, 3, 0.7);
  },

  studio(r) {
    const base = r.pick(['#d9a066', '#2f6f73', '#c8683f']);
    let s = bg(base) + many(8, i => line(`M0 ${i * 84 + 30}H800`, '#000', 2, { opacity: 0.08 }));
    s += path('M60 0H260L620 600H380Z', '#fff2d6', { opacity: 0.15 });
    s += group('rotate(-8 400 300)', rect(262, 176, 292, 266, '#000', { opacity: 0.18 }) + rect(250, 164, 292, 266, '#fbf4e4')
      + circ(r.n(340, 450), r.n(250, 300), r.n(48, 74), '#a43d1d') + path('M272 408C320 300 380 420 430 340S500 300 520 330V408Z', '#163422') + circ(468, 226, 30, '#ffba20') + line('M286 214c30 -26 60 22 94 -6', '#2f7f86', 12));
    const jars = ['#a43d1d', '#ffba20', '#163422', '#2f7f86', '#e86f51', '#7257ad', '#b6ff3c'];
    s += many(6, i => circ(186 + r.n(-14, 14), 160 + i * 62, 25, '#f6ecd6') + circ(186, 160 + i * 62, 17, jars[i]));
    s += [[596, 250, 24], [636, 262, 30], [674, 246, 18]].map(([x, y, a]) => group(`rotate(${a} ${x} ${y})`, rect(x - 6, y - 90, 12, 180, '#7c4a2c', { rx: 6 }) + rect(x - 8, y - 106, 16, 24, '#cfc8bc') + path(`M${x - 8} ${y - 106}q8 -40 16 0Z`, r.pick(jars)))).join('');
    s += group('rotate(18 330 500)', line('M300 500l76 -22M300 478l76 22', '#2b2124', 8) + circ(292, 504, 15, 'none', { stroke: '#2b2124', 'stroke-width': 7 }) + circ(292, 474, 15, 'none', { stroke: '#2b2124', 'stroke-width': 7 }));
    s += rect(430, 478, 210, 26, '#f2d58a', { rx: 4, transform: 'rotate(-5 535 490)' }) + many(16, i => line(`M${442 + i * 12} ${f(498 - i * 1.05)}v-${i % 4 ? 7 : 12}`, '#6b4a2a', 2));
    return s + speckle(r, 90, 120, 110, 580, 440, '#fbf4e4', 1.5, 5, 0.55) + speckle(r, 40, 120, 110, 580, 440, '#a43d1d', 2, 7, 0.75) + crown(r, 726, 90, 100, ['#3d6b43', '#5b8a4c', '#2c5236'], 18);
  },
};

// ---------------------------------------------------------------- scene choice
// Title keywords win, most specific first; then categories; then a hash-picked fallback.
const BY_WORDS = [
  [/\b(pottery|clay|ceramics?|kiln)\b/, 'pottery'], [/\b(vinyl|records?|listening|dj set)\b/, 'vinyl'],
  [/\b(open mic|poetry|comedy|spoken word|storytelling|karaoke|talk|panel)\b/, 'mic'],
  [/\b(yoga|meditat\w*|breathwork|pilates|sound bath)\b/, 'yoga'], [/\b(murals?|street art|graffiti)\b/, 'mural'],
  [/\b(gallery|exhibition|museum|photography)\b/, 'gallery'], [/\bmarkets?\b|\b(fair|bazaar|pop-?up|thrift)\b/, 'market'],
  [/\b(salsa|dance|dancing|bachata|kizomba)\b/, 'dance'], [/\b(afrobeats?|amapiano|nightclub|club night|party|rave|dj)\b/, 'club'],
  [/\b(coffee|cafe|café|breakfast|book club)\b/, 'coffee'],
  [/\b(supper|dinner|lunch|brunch|long table|feast|tasting|chef|cook\w*|food)\b/, 'table'],
  [/\b(rooftop|sunset|golden hour|terrace|cocktails?|mixology|jazz|skyline)\b/, 'rooftop'],
  [/\b(sunrise|hike|hiking|ngong|summit|ridge|climb|camp\w*|trek)\b/, 'ridge'],
  [/\b(tea|tigoni|cycl\w*|bikes?|ride|farm)\b/, 'tea'], [/\b(forest|walk|karura|trail|birds?|nature|park|run)\b/, 'forest'],
  [/\b(paint\w*|craft\w*|workshop|class|sew\w*|print\w*|make)\b/, 'studio'],
];
const BY_CATEGORY = {
  'Live Music': ['rooftop', 'vinyl', 'mic'], 'Nightlife': ['club', 'dance'], 'Outdoors': ['forest', 'ridge', 'tea'],
  'Food & Drink': ['table', 'coffee', 'market'], 'Arts & Culture': ['gallery', 'mural'], 'Wellness': ['yoga', 'forest'],
  'Workshops': ['studio', 'pottery'], 'Networking': ['coffee', 'rooftop'],
  'Markets': ['market'], 'Theatre': ['mic', 'gallery'], 'Film & Talks': ['mic', 'gallery'], 'Sport': ['ridge', 'forest'],
};
function sceneFor(title, categories, seed) {
  const hit = BY_WORDS.find(([re]) => re.test(title));
  if (hit) return hit[1];
  const options = categories.map(c => BY_CATEGORY[c]).find(Boolean) || ['rooftop', 'ridge', 'mural', 'market'];
  return options[seed % options.length];
}

const memo = new Map();
export function artFor(event) {
  const e = event || {};
  const categories = Array.isArray(e.categories) ? e.categories : [];
  const title = String(e.title || '').toLowerCase();
  const id = String(e.id || title || 'city');
  const key = JSON.stringify([id, title, categories]);
  let uri = memo.get(key);
  if (!uri) {
    const seed = hash(id);
    const r = rng(seed);
    const body = SCENES[sceneFor(title, categories, seed)](r, title);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600" preserveAspectRatio="xMidYMid slice">${body}${grain(r)}</svg>`;
    uri = 'data:image/svg+xml,' + encodeURIComponent(svg);
    if (memo.size > 300) memo.clear(); // the organiser form can make many keys while typing
    memo.set(key, uri);
  }
  return uri;
}

// ---------------------------------------------------------------- time-of-day sky
// A small, city-neutral window of sky for headers: sun or moon, hills, low roofs, one pin.
// Transparent background, so the stylesheet's sky colour shows through. No landmarks, no text.
const SKY = {
  morning:   { orb:'#ffb02e', halo:'#ffd36b', x:128, y:80,  far:'#e3a58a', near:'#2f5b43', roof:'#163422', lit:false },
  afternoon: { orb:'#ffcf33', halo:'#fff0a8', x:138, y:48,  far:'#8fbcae', near:'#2f6a45', roof:'#163422', lit:false },
  evening:   { orb:'#ffc978', halo:'#ff9a4d', x:150, y:80,  far:'#6d2c45', near:'#35182f', roof:'#1c0d1d', lit:true },
  night:     { orb:'#f4f0d6', halo:'#a9b4ff', x:156, y:44,  far:'#252a5c', near:'#141a38', roof:'#0a0e22', lit:true },
};
const skyMemo = {};
export function skyArt(part) {
  const p = SKY[part] || SKY.evening;
  if (!skyMemo[part]) {
    const r = rng(hash('sky-' + part));
    const night = part === 'night';
    let s = glow('halo', p.halo, 0.75) + circ(p.x, p.y, 54, 'url(#halo)') + circ(p.x, p.y, 21, p.orb);
    if (night) s += circ(p.x + 10, p.y - 7, 18, '#1b2150') + speckle(r, 34, 8, 6, 204, 78, '#fdf6d8', 0.6, 1.7, 0.9);
    if (part === 'evening') s += speckle(r, 10, 20, 8, 180, 40, '#ffe9c4', 0.6, 1.3, 0.8);
    if (part === 'morning' || part === 'afternoon') s += bird(54, 40, 8, '#33503f') + bird(74, 52, 5, '#33503f');
    s += path('M0 118C34 88 62 94 92 108S160 84 220 100V150H0Z', p.far, { opacity: 0.9 });
    s += path('M0 130C46 108 92 138 140 122S196 112 220 120V150H0Z', p.near);
    [[22, 20, 22], [46, 16, 14], [66, 24, 18]].forEach(([x, w, h]) => {
      s += rect(x, 150 - h - 6, w, h + 6, p.roof, { rx: 2 });
      if (p.lit) s += rect(x + 5, 150 - h, 4, 5, '#ffd77d') + rect(x + w - 9, 150 - h + 8, 4, 5, '#ffd77d', { opacity: 0.7 });
    });
    s += line('M170 124v-14', '#fffdf6', 2.5) + circ(170, 105, 7, '#b6ff3c', { stroke: p.roof, 'stroke-width': 2 });
    skyMemo[part] = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 150" preserveAspectRatio="xMaxYMax slice">${s}</svg>`);
  }
  return skyMemo[part];
}
