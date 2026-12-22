/* ========================================================================
   scene.js: the room for Hide & Seek, as inline SVG and plain markup.
   Pictures only: the rules are in logic.js, the controls in game.js, and
   scene.css decides what each state looks like. Everything returned here is
   aria-hidden; the buttons around it carry the words.
   ======================================================================== */

/** DOM order, which is also the Tab and VoiceOver order. It never changes. */
export const SPOTS = [
  { id: 'bookshelf', name: 'Bookshelf' },
  { id: 'curtain', name: 'Curtain' },
  { id: 'couch', name: 'Couch' },
  { id: 'table', name: 'Table' },
  { id: 'plant', name: 'Plant' },
];

const svg = (w, h, body, cls = '') =>
  `<svg ${cls ? `class="${cls}" ` : ''}viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">${body}</svg>`;

const grad = (id, from, to, dir = 'x1="0" y1="0" x2="0" y2="1"') =>
  `<linearGradient id="hs-${id}" ${dir}><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

const star = (x, y, r, fill, extra = '') => {
  const p = [];
  for (let i = 0; i < 10; i += 1) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const q = i % 2 ? r * 0.45 : r;
    p.push(`${(x + q * Math.cos(a)).toFixed(1)},${(y + q * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${p.join(' ')}" fill="${fill}" ${extra}/>`;
};

/* ---------- furniture ---------- */

const BOOKS = ['#E36FA8', '#6FA8E8', '#F2C66D', '#58C4B0', '#B58CE6', '#F08C8C', '#8FD0F0', '#D9A6EC'];

function bookshelf() {
  const rows = [58, 104, 150, 196];
  let books = '';
  rows.forEach((base, row) => {
    let x = 16;
    for (let i = 0; i < 9; i += 1) {
      const w = 7 + ((row * 3 + i * 5) % 5);
      const h = 24 + ((row * 7 + i * 4) % 9);
      if ((row === 0 && i > 4) || (row === 2 && i < 3) || x + w > 112) { if (row === 2 && i < 3) x += 11; continue; }
      const lean = (row === 1 && i === 7) || (row === 3 && i === 5) ? ` transform="rotate(9 ${x} ${base})"` : '';
      books += `<g${lean}><rect x="${x}" y="${base - h}" width="${w}" height="${h}" rx="1.5" fill="${BOOKS[(row * 5 + i * 3) % 8]}"/><rect x="${x + 1.5}" y="${base - h + 5}" width="${w - 3}" height="2" fill="#fff" opacity=".45"/></g>`;
      x += w + 1.5;
    }
  });
  return svg(130, 235, `<defs>${grad('shelf', '#7B539E', '#533474')}</defs>
    <rect x="4" y="6" width="122" height="222" rx="8" fill="url(#hs-shelf)"/>
    <rect x="0" y="2" width="130" height="11" rx="5" fill="#9A70BF"/>
    <rect x="12" y="20" width="106" height="180" rx="4" fill="#2E1D49"/>
    ${books}
    ${rows.map((y) => `<rect x="12" y="${y}" width="106" height="5" fill="#8A61AE"/>`).join('')}
    <g><circle cx="97" cy="43" r="11" fill="#F2C66D"/><path d="M88 38q9 5 19 2" stroke="#D99A4E" stroke-width="2.4" fill="none"/><ellipse cx="97" cy="43" rx="18" ry="4.6" fill="none" stroke="#F7E3B0" stroke-width="2.2" transform="rotate(-16 97 43)"/><rect x="93" y="54" width="8" height="4" fill="#9A70BF"/></g>
    <g><rect x="18" y="121" width="24" height="29" rx="2" fill="#F2C66D"/><rect x="21" y="124" width="18" height="23" fill="#4B3A7C"/><path d="M30 142l-6-6a3.6 3.6 0 0 1 6-4 3.6 3.6 0 0 1 6 4z" fill="#F58DBE"/></g>
    <rect x="8" y="205" width="114" height="20" rx="4" fill="#65438A"/>
    <rect x="10" y="226" width="16" height="9" rx="2" fill="#3C2459"/><rect x="104" y="226" width="16" height="9" rx="2" fill="#3C2459"/>`);
}

function curtain() {
  const drape = (side) => {
    const flip = side === 'r' ? ' transform="translate(190 0) scale(-1 1)"' : '';
    return `<g class="hs-drape hs-drape-${side}"><g${flip}>
      <path d="M8 18H96C97 90 93 190 97 291Q86 299 75 291T53 291 31 291 6 291C10 190 8 90 8 18Z" fill="url(#hs-drape)"/>
      ${[24, 42, 60, 78].map((x, i) => `<path d="M${x} 20C${x + 2} 110 ${x - 3} 200 ${x - 1 + (i % 2)} 290" stroke="#2C4C92" stroke-width="3" opacity=".55" fill="none"/><path d="M${x + 7} 20C${x + 9} 110 ${x + 4} 200 ${x + 6} 290" stroke="#A9CBF7" stroke-width="2" opacity=".35" fill="none"/>`).join('')}
      ${[[33, 62], [69, 96], [30, 142], [71, 176], [35, 226], [72, 252]].map(([x, y]) => star(x, y, 5, '#F7E3B0', 'opacity=".85"')).join('')}
      <path d="M6 282Q50 292 97 282V291Q86 299 75 291T53 291 31 291 6 291Z" fill="#F2C66D" opacity=".8"/></g></g>`;
  };
  return svg(190, 300, `<defs>${grad('drape', '#6A9BE6', '#3E66B4')}</defs>
    ${drape('l')}${drape('r')}
    <rect x="2" y="7" width="186" height="8" rx="4" fill="#E8C98A"/><circle cx="5" cy="11" r="8" fill="#F7E3B0"/><circle cx="185" cy="11" r="8" fill="#F7E3B0"/>
    ${[18, 40, 62, 84, 106, 128, 150, 172].map((x) => `<circle cx="${x}" cy="14" r="5" fill="none" stroke="#F7E3B0" stroke-width="2.4"/>`).join('')}`);
}

function couch() {
  return svg(230, 135, `<defs>${grad('couch', '#EE8FBE', '#C4609A')}${grad('seat', '#F6A9CE', '#D678AB')}</defs>
    <rect x="22" y="120" width="12" height="15" rx="3" fill="#5A2F63"/><rect x="196" y="120" width="12" height="15" rx="3" fill="#5A2F63"/>
    <path d="M24 100V34Q24 8 52 8Q84 0 115 8Q146 0 178 8Q206 8 206 34V100Z" fill="url(#hs-couch)"/>
    <path d="M115 10V74" stroke="#A94C84" stroke-width="2.5" opacity=".6"/>
    ${[[70, 30], [70, 54], [160, 30], [160, 54]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.2" fill="#A94C84" opacity=".75"/>`).join('')}
    <rect x="26" y="70" width="89" height="34" rx="11" fill="url(#hs-seat)"/><rect x="115" y="70" width="89" height="34" rx="11" fill="url(#hs-seat)"/>
    <rect x="18" y="98" width="194" height="27" rx="9" fill="#B9548F"/>
    <path d="M4 66Q4 48 20 48T38 66V118Q38 125 30 125H12Q4 125 4 118Z" fill="#DB7AAE"/><path d="M192 66Q192 48 210 48T226 66V118Q226 125 218 125H200Q192 125 192 118Z" fill="#DB7AAE"/>
    <path d="M10 62Q12 53 21 53" stroke="#FBD0E5" stroke-width="3" stroke-linecap="round" fill="none" opacity=".8"/><path d="M198 62Q200 53 209 53" stroke="#FBD0E5" stroke-width="3" stroke-linecap="round" fill="none" opacity=".8"/>
    <rect x="44" y="44" width="34" height="34" rx="8" fill="#5FC6C0" transform="rotate(-9 61 61)"/>${star(61, 61, 9, '#EFFFFC', 'opacity=".9"')}
    <rect x="156" y="46" width="31" height="31" rx="8" fill="#9C86EA" transform="rotate(10 171 61)"/><path d="M171.5 68l-6-6a3.7 3.7 0 0 1 6-4 3.7 3.7 0 0 1 6 4z" fill="#FBE4F1"/>`);
}

function table() {
  return svg(170, 110, `<defs>${grad('cloth', '#EFE4FF', '#B9A0E4')}</defs>
    <path d="M12 38Q85 58 158 38L166 100Q153 110 140 101T113 102 85 103 57 102 30 101 4 100Z" fill="url(#hs-cloth)"/>
    ${[34, 60, 85, 110, 136].map((x) => `<path d="M${x} 46Q${x + (x - 85) * 0.05} 76 ${x + (x - 85) * 0.1} 101" stroke="#8E73C4" stroke-width="2.4" opacity=".5" fill="none"/>`).join('')}
    <path d="M5 93Q85 109 165 93L166 100Q153 110 140 101T113 102 85 103 57 102 30 101 4 100Z" fill="#E36FA8" opacity=".85"/>
    <ellipse cx="85" cy="38" rx="74" ry="13" fill="#FBF6FF"/><ellipse cx="85" cy="36.5" rx="68" ry="10" fill="#E4D5FA"/>
    <g><path d="M96 12h28v13q0 11-14 11T96 25Z" fill="#5FC6C0"/><path d="M124 16q10 0 9 7t-11 6" stroke="#5FC6C0" stroke-width="4" fill="none"/><ellipse cx="110" cy="12" rx="14" ry="3.6" fill="#2E6F78"/><path class="hs-steam" d="M106 7q-4-3 0-7M114 7q-4-3 0-7" stroke="#fff" stroke-width="2" stroke-linecap="round" fill="none" opacity=".6"/></g>
    <g><ellipse cx="54" cy="37" rx="23" ry="5.5" fill="#fff"/><path d="M40 34q14 6 28 0l-2-6q-12-6-24 0z" fill="#E8A85F"/><path d="M40 29q4-9 14-9t14 9q-4 4-7 1t-7 1-7-1-7-1z" fill="#F58DBE"/><circle cx="54" cy="17" r="4" fill="#D93F6B"/></g>`);
}

function plant() {
  const leaf = (x, y, rot, len, fill, vein) => `<g transform="translate(${x} ${y}) rotate(${rot})"><path d="M0 0C-${len * 0.36} -${len * 0.3} -${len * 0.3} -${len * 0.82} 0 -${len}C${len * 0.3} -${len * 0.82} ${len * 0.36} -${len * 0.3} 0 0Z" fill="${fill}"/><path d="M0 -2V-${len * 0.86}" stroke="${vein}" stroke-width="2" opacity=".55"/></g>`;
  return svg(100, 180, `<defs>${grad('pot', '#F7C978', '#D98F5E')}</defs>
    ${leaf(48, 124, -62, 54, '#2C8A7C', '#8FE0C6')}${leaf(52, 124, 62, 54, '#2C8A7C', '#8FE0C6')}
    ${leaf(48, 122, -34, 84, '#38A78D', '#B8F2DC')}${leaf(52, 122, 36, 82, '#38A78D', '#B8F2DC')}
    ${leaf(50, 122, -10, 114, '#4CC3A0', '#D6FBEA')}${leaf(51, 124, 15, 98, '#43B597', '#D6FBEA')}
    ${leaf(47, 126, -48, 50, '#5AD0AE', '#E4FFF3')}${leaf(53, 126, 50, 50, '#5AD0AE', '#E4FFF3')}
    <path d="M18 122H82L74 174Q73 180 66 180H34Q27 180 26 174Z" fill="url(#hs-pot)"/><rect x="13" y="114" width="74" height="15" rx="6" fill="#FBDDA0"/>`);
}

const ART = { bookshelf, curtain, couch, table, plant };

/* ---------- clues ---------- */

// Her tail: a round puff ball, as on the Pom herself (the app's tailView), with
// the soft lobes of her mane round the edge so it reads as fluff on its own.
// Its gradients sit in backdrop(), once, not in all five spots.
const lobes = (count, turn, reach, r, fill) => Array.from({ length: count }, (_, i) => {
  const angle = ((i + turn) / count) * 2 * Math.PI;
  return `<circle cx="${(32 + reach * Math.cos(angle)).toFixed(1)}" cy="${(32 + reach * Math.sin(angle)).toFixed(1)}" r="${r}" fill="url(#hs-${fill})"/>`;
}).join('');
const TAIL = svg(64, 64, `<circle cx="32" cy="32" r="22" fill="var(--hs-fur)"/>${lobes(10, 0, 21, 10.5, 'tuft')}${lobes(7, 0.5, 11.5, 10.5, 'curl')}<circle cx="30" cy="29" r="15" fill="url(#hs-puff)"/>`);
const SHAKE = svg(14, 44, '<path d="M9 3Q1 11 8 19T8 41" stroke="#FFF3C9" stroke-width="4" stroke-linecap="round" fill="none"/>');
const BURST = svg(200, 200, [[100, 34, 11], [68, 44, 8], [134, 43, 9], [47, 52, 6], [155, 53, 7], [82, 24, 5], [120, 22, 5]].map(([x, y, r], i) => star(x, y, r, i % 2 ? '#FFD9EC' : '#FFE9A8')).join(''));
const CROSS = svg(12, 12, '<path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>', 'hs-cross');

/** What goes inside one spot's button. Every spot gets the same parts, so
    nothing in the markup gives her away. */
export function spotInner(id) {
  const spot = SPOTS.find((s) => s.id === id);
  return `<span class="hs-burst" aria-hidden="true">${BURST}</span>`
    + '<span class="hs-pom" aria-hidden="true"><img class="hs-pom-img" alt="" width="360" height="264"></span>'
    + `<span class="hs-tail" aria-hidden="true">${TAIL}</span>`
    + `<span class="hs-art" aria-hidden="true">${ART[id]()}</span>`
    + `<span class="hs-lines" aria-hidden="true">${SHAKE}${SHAKE}</span>`
    + '<span class="hs-bark" aria-hidden="true">!</span>'
    + `<span class="hs-tag" aria-hidden="true">${CROSS}${spot.name}</span>`;
}

/* ---------- the room behind them ---------- */

export function backdrop() {
  const stop = (offset, colour, opacity = 1) => `<stop offset="${offset}" style="stop-color: var(--hs-${colour})" stop-opacity="${opacity}"/>`;
  const round = (id, ...stops) => `<radialGradient id="hs-${id}">${stops.join('')}</radialGradient>`;
  const fur = round('tuft', stop(0, 'fur'), stop(0.7, 'fur', 0.92), stop(1, 'fur', 0.6))
    + round('curl', stop(0, 'light', 0.62), stop(1, 'light', 0.06))
    + round('puff', stop(0, 'light', 0.75), stop(1, 'light', 0));
  const pane = svg(150, 230, `<defs>${fur}${grad('night', '#10143F', '#3B2C78')}<radialGradient id="hs-moon"><stop offset="0" stop-color="#FFFBE6"/><stop offset="1" stop-color="#F4E2A6"/></radialGradient></defs>
    <rect width="150" height="230" rx="12" fill="#E9DDFB"/><rect x="9" y="9" width="132" height="212" rx="6" fill="url(#hs-night)"/>
    <path d="M9 150Q45 118 80 138T141 112V150Q100 166 70 160T9 184Z" fill="#58C4B0" opacity=".3"/><path d="M9 122Q50 96 90 112T141 84V108Q100 128 66 124T9 148Z" fill="#E36FA8" opacity=".26"/>
    <circle cx="75" cy="62" r="33" fill="#FFF6CF" opacity=".16"/><circle cx="75" cy="62" r="21" fill="url(#hs-moon)"/><circle cx="68" cy="57" r="4" fill="#E9D08C" opacity=".6"/><circle cx="82" cy="68" r="5" fill="#E9D08C" opacity=".5"/>
    <g fill="#fff">${[[28, 34, 1.6], [52, 24, 1.1], [112, 30, 1.8], [124, 62, 1.2], [34, 84, 1.3], [104, 96, 1.5], [58, 104, 1.1], [120, 132, 1.3]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
    <path d="M9 221V196Q34 178 62 192T112 186T141 192V221Z" fill="#1C1646"/><path d="M75 9V221M9 116H141" stroke="#E9DDFB" stroke-width="6"/>`);
  const bulbs = [];
  for (let i = 0; i <= 16; i += 1) {
    const x = i * 50;
    const y = 8 + 20 * Math.abs(Math.sin((Math.PI * i) / 4));
    // The glow is two faint circles: Safari draws no filter inside an SVG.
    bulbs.push(`<g transform="translate(${x} ${(y + 6).toFixed(1)})"><circle r="11" fill="#FFE9A8" opacity=".16"/><circle r="7.5" fill="#FFE9A8" opacity=".3"/><circle r="4.6" fill="${['#FFE9A8', '#FFB9DA', '#BFE6FF', '#CDBBFF'][i % 4]}"/></g>`);
  }
  const lights = svg(800, 40, `<path d="${[0, 200, 400, 600].map((x) => `M${x} 8Q${x + 100} 48 ${x + 200} 8`).join('')}" stroke="#9E86C9" stroke-width="2" fill="none"/>${bulbs.join('')}`);
  const paw = '<g fill="#F9D3E6" opacity=".7"><ellipse cx="200" cy="52" rx="21" ry="10"/><ellipse cx="172" cy="40" rx="9" ry="5"/><ellipse cx="190" cy="33" rx="9" ry="5"/><ellipse cx="211" cy="33" rx="9" ry="5"/><ellipse cx="229" cy="40" rx="9" ry="5"/></g>';
  const rug = svg(400, 90, `<ellipse cx="200" cy="46" rx="198" ry="43" fill="#8E4F9A"/><ellipse cx="200" cy="44" rx="198" ry="43" fill="#C46BA6"/><ellipse cx="200" cy="44" rx="176" ry="37" fill="#7C59B8"/><ellipse cx="200" cy="44" rx="166" ry="34" fill="none" stroke="#F2C9E2" stroke-width="2.5" stroke-dasharray="9 8"/><ellipse cx="200" cy="44" rx="128" ry="25" fill="#9C74D2"/>${paw}`);
  const portrait = (coat, cls) => `<span class="hs-portrait ${cls}"><img src="images/pom/${coat}_head.webp" alt="" width="120" height="120"></span>`;
  return `<div class="hs-back" aria-hidden="true"><div class="hs-wall"></div><div class="hs-lights">${lights}</div>
    ${portrait('creamWhite', 'hs-p1')}${portrait('black', 'hs-p2')}
    <div class="hs-panels"></div><div class="hs-window">${pane}</div><div class="hs-floor"></div><div class="hs-beam"></div><div class="hs-rug">${rug}</div></div>`;
}
