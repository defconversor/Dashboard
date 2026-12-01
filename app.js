const META = {op: DATA.meta_op, nc: DATA.meta_nc};
const REFS = [30, 90];                    // líneas de referencia del gráfico de días (como en QuickSight)
const MES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const DAY = 86400000, tCorte = Date.parse(CORTE);
const EST = {cer: 'Cerrado', nc: 'No Cliente', imp: 'En implementación'};

const D = DATA.rows.map(r => {
  const t = Date.parse(r.c), tf = r.f ? Date.parse(r.f) : null, nc = r.e === 'No Cliente';
  const cer = (tf !== null && !nc) || r.e === 'Nativos Digitales' || r.e === 'TAM Incubación';
  const dcierre = (tf !== null && !nc) ? Math.round((tf - t) / DAY) : null;
  const dproy = nc ? null : Math.round(((tf !== null ? tf : tCorte) - t) / DAY);
  const dias = tf !== null ? Math.round((tf - t) / DAY) : (nc ? null : Math.round((tCorte - t) / DAY));
  return Object.assign({}, r, {t, tf, nc, cer, dcierre, dproy, dias, est: nc ? 'nc' : (cer ? 'cer' : 'imp'),
    m: +r.c.slice(5,7) - 1, q: Math.floor((+r.c.slice(5,7) - 1) / 3) + 1});
});
const maxMonth = Math.max(...D.map(r => r.m));
const consultores = [...new Set(D.map(r => r.co))].sort((a, b) => a.localeCompare(b, 'es'));

const state = {qs: [], cons: [], meses: [], mes: null, est: null, etapa: null, sinMotivo: false,
  sort: {k: 'conv', dir: -1}, dsort: {k: 'c', dir: -1}, search: '', page: 1, tex: false, compare: false};
const UI = {open: {}};
const SYNCS = [];

// ---------- utilidades ----------
const nf = d => new Intl.NumberFormat('es-CL', {minimumFractionDigits: d, maximumFractionDigits: d});
const f0 = nf(0), f1 = nf(1), f2 = nf(2);
const pct = (v, d = 2) => v == null ? '—' : nf(d).format(v * 100) + ' %';
const num = (v, d = 2) => v == null ? '—' : nf(d).format(v);
const pp = v => (v >= 0 ? '+' : '−') + f1.format(Math.abs(v) * 100) + ' pp';
const mean = a => { const x = a.filter(v => v != null); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; };
const el = (tag, attrs, ...kids) => { const e = document.createElement(tag); for (const k in (attrs || {})) { if (attrs[k] == null) continue; if (k === 'class') e.className = attrs[k]; else e.setAttribute(k, attrs[k]); } kids.forEach(c => e.append(c)); return e; };
const svgEl = (tag, attrs) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in (attrs || {})) e.setAttribute(k, attrs[k]); return e; };
const fmtDate = s => s ? s.slice(8,10) + '/' + s.slice(5,7) + '/' + s.slice(0,4) : '—';
const inQ = r => !state.qs.length || state.qs.includes(r.q);
const periodLabel = () => state.qs.length ? state.qs.map(x => 'Q' + x).join(' + ') + ' 2026' : 'Todo 2026';
const prevLabel = () => { const p = prevQs(); return p ? p.map(x => 'Q' + x).join(' + ') : ''; };
/* trimestres previos de igual tamaño, solo si la selección es contigua y hay datos antes (Q3+Q4 → Q1+Q2) */
function prevQs() {
  const a = [...state.qs].sort((x, y) => x - y), n = a.length; if (!n || state.meses.length) return null;
  if (a[n - 1] - a[0] !== n - 1 || a[0] - n < 1) return null;
  return a.map(x => x - n);
}

function metrics(rows) {
  const asig = rows.length, cer = rows.filter(r => r.cer).length, nc = rows.filter(r => r.nc).length, imp = asig - cer - nc;
  const mrrCer = rows.filter(r => r.cer).reduce((s, r) => s + (r.mrr || 0), 0);
  const mrrRiesgo = rows.filter(r => r.nc).reduce((s, r) => s + (r.mrr || 0), 0);
  const conv = asig ? cer / asig : null, pnc = asig ? nc / asig : null, pimp = asig ? imp / asig : null, pot = asig ? (cer + imp) / asig : null;
  return {asig, cer, nc, imp, mrrCer, mrrRiesgo, conv, pnc, pimp, pot,
    brecha: conv == null ? null : conv - META.op, brechaNC: pnc == null ? null : META.nc - pnc,
    estado: conv == null ? null : (conv >= META.op ? 'Cumple' : (pot < META.op ? 'Crítico' : 'Meta Alcanzable')),
    pc: mean(rows.map(r => r.dcierre)), pp: mean(rows.map(r => r.dproy))};
}
/* Filtro cruzado: slice(excl) aplica todos los filtros salvo los listados en excl
   (así un gráfico que origina un filtro sigue mostrando el contexto y solo resalta la selección). */
function slice(excl = []) {
  const ex = k => excl.includes(k);
  return D.filter(r => inQ(r) &&
    (!state.meses.length || state.meses.includes(r.m)) &&
    (ex('cons') || !state.cons.length || state.cons.includes(r.co)) &&
    (ex('mes') || state.mes == null || r.m === state.mes) &&
    (ex('est') || !state.est || r.est === state.est) &&
    (ex('etapa') || !state.etapa || state.etapa.list.includes(r.e)) &&
    (ex('sinMotivo') || !state.sinMotivo || !r.mo));
}
function monthsInPeriod() {
  const all = []; for (let m = 0; m <= maxMonth; m++) all.push(m);
  const q = state.qs.length ? all.filter(m => state.qs.includes(Math.floor(m / 3) + 1)) : all;
  return state.meses.length ? q.filter(m => state.meses.includes(m)) : q;
}
function setF(patch) { Object.assign(state, patch); state.page = 1; renderAll(); }
const sameEtapa = (a, b) => a && b && a.list.join('|') === b.list.join('|');

// ---------- tooltip ----------
const tip = document.getElementById('tip');
function showTip(ev, title, rows, hint) {
  tip.replaceChildren(el('div', {class: 't'}, title));
  rows.forEach(r => {
    const key = el('span', {class: r.line ? 'lk' : 'sw'}); key.style[r.line ? 'borderTopColor' : 'background'] = r.color;
    tip.append(el('div', {class: 'r'}, el('span', {class: 'n'}, key, r.name), el('b', {}, r.value)));
  });
  if (hint) tip.append(el('div', {class: 'h'}, hint));
  tip.style.display = 'block';
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + w > innerWidth - 8) x = ev.clientX - w - 14;
  if (y + h > innerHeight - 8) y = innerHeight - h - 8;
  tip.style.left = Math.max(8, x) + 'px'; tip.style.top = Math.max(8, y) + 'px';
}
const hideTip = () => { tip.style.display = 'none'; };

// ---------- ejes y marcas ----------
function niceMax(v, steps = 4) {
  if (v <= 0) return {max: 1, step: 1};
  const raw = v / steps, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw);
  return {max: Math.ceil(v / step) * step, step};
}
function topRounded(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + w - r},${y} Q${x + w},${y} ${x + w},${y + r} L${x + w},${y + h} Z`;
}
function patternDefs(svg) {
  const defs = svgEl('defs');
  [['tx1', 'var(--series-6)', 45, 5], ['tx2', 'var(--series-8)', 135, 5], ['tx3', 'var(--series-1)', 45, 7]].forEach(([id, col, ang, sp]) => {
    const p = svgEl('pattern', {id, width: sp, height: sp, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(' + ang + ')'});
    const bg = svgEl('rect', {width: sp, height: sp}); bg.style.fill = col;
    const ln = svgEl('line', {x1: 0, y1: 0, x2: 0, y2: sp, 'stroke-width': 2}); ln.style.stroke = 'color-mix(in srgb, ' + col + ' 55%, black)';
    p.append(bg, ln); defs.append(p);
  });
  svg.append(defs);
}
function detailsTable(key, headers, bodyRows) {
  const d = el('details', {}, el('summary', {}, 'Ver como tabla'),
    el('div', {class: 'tbl-wrap'}, el('table', {}, el('thead', {}, el('tr', {}, ...headers.map((h, i) => el('th', {class: i ? '' : 'l'}, h)))), el('tbody', {}, ...bodyRows))));
  if (UI.open[key]) d.open = true;
  d.addEventListener('toggle', () => { UI.open[key] = d.open; });
  return d;
}

// ---------- módulo: barras apiladas ----------
const SERIES_A = [
  {k: 'cer', name: 'Proyectos Cerrados', color: 'var(--series-6)', pat: 'tx1'},
  {k: 'nc', name: 'Proyectos No Cliente', color: 'var(--series-8)', pat: 'tx2'},
  {k: 'imp', name: 'Proyectos En Implementación', color: 'var(--series-1)', pat: 'tx3'}
];
function renderA(host) {
  const rows = slice(['mes', 'est']), months = monthsInPeriod();
  const data = months.map(m => ({m, ...metrics(rows.filter(r => r.m === m))}));
  const W = Math.max(host.clientWidth, 320), H = 232, ml = 30, mr = 6, mt = 16, mb = 22;
  const svg = svgEl('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Barras apiladas por mes de asignación. Clic en un segmento para filtrar.'});
  patternDefs(svg);
  let {max, step} = niceMax(Math.max(1, ...data.map(d => d.asig))); if (step < 1) { step = 1; max = Math.max(1, Math.ceil(max)); }
  const y = v => mt + (H - mt - mb) * (1 - v / max);
  for (let v = 0; v <= max + 1e-9; v += step) {
    svg.append(svgEl('line', {x1: ml, x2: W - mr, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1}));
    const t = svgEl('text', {x: ml - 5, y: y(v) + 3.5, 'text-anchor': 'end'}); t.textContent = f0.format(v); svg.append(t);
  }
  const slot = (W - ml - mr) / Math.max(1, data.length), bw = Math.max(14, Math.min(64, slot * 0.55));
  const anySel = state.mes != null || state.est;
  const ranges = {};
  data.forEach((d, i) => {
    const cx = ml + slot * i + slot / 2, x = cx - bw / 2, g = svgEl('g', {tabindex: 0, role: 'button', 'aria-label': `${MES[d.m]}: ${d.cer} cerrados, ${d.nc} No Cliente, ${d.imp} en implementación. Enter para filtrar el mes.`});
    const monthOn = state.mes == null || state.mes === d.m;
    let acc = 0; const vis = SERIES_A.filter(s => d[s.k] > 0); ranges[d.m] = [];
    SERIES_A.forEach(s => {
      const v = d[s.k]; if (v <= 0) return;
      const y1 = y(acc), y0 = y(acc + v); acc += v;
      const isTop = vis[vis.length - 1] === s, gap = vis[0] === s ? 0 : 2, hh = Math.max(1, (y1 - y0) - gap);
      ranges[d.m].push({k: s.k, y0, y1});
      const shape = isTop ? svgEl('path', {d: topRounded(x, y0, bw, hh, 4)}) : svgEl('rect', {x, y: y0, width: bw, height: hh});
      shape.style.fill = state.tex ? `url(#${s.pat})` : s.color;
      const on = monthOn && (!state.est || state.est === s.k);
      if (anySel && !on) shape.style.opacity = '0.28';
      if (state.mes === d.m && state.est === s.k) { shape.style.stroke = 'var(--text-primary)'; shape.style.strokeWidth = '1.5'; }
      g.append(shape);
      const txt = f0.format(v);
      if (hh >= 15 && txt.length * 6.4 + 8 <= bw) { const t = svgEl('text', {x: cx, y: y0 + hh / 2 + 3.5, 'text-anchor': 'middle', class: 'seglabel'}); t.textContent = txt; if (anySel && !on) t.style.opacity = '0.4'; g.append(t); }
    });
    if (d.asig > 0) { const t = svgEl('text', {x: cx, y: y(d.asig) - 5, 'text-anchor': 'middle'}); t.textContent = f0.format(d.asig); g.append(t); }
    const xl = svgEl('text', {x: cx, y: H - 6, 'text-anchor': 'middle'}); xl.textContent = MES[d.m]; if (state.mes === d.m) xl.style.fontWeight = '700'; g.append(xl);
    const hit = svgEl('rect', {x: cx - slot / 2, y: mt, width: slot, height: H - mt - mb, fill: 'transparent', class: 'clk'}); g.append(hit);
    const segAt = ev => { const r = svg.getBoundingClientRect(), sy = (ev.clientY - r.top) * (W / r.width); const f = ranges[d.m].find(s => sy >= s.y0 - 1 && sy <= s.y1 + 1); return f ? f.k : null; };
    const pick = k => { const nu = {mes: d.m, est: k}; setF(state.mes === nu.mes && state.est === nu.est ? {mes: null, est: null} : nu); };
    const show = ev => {
      const pt = ev.type === 'focus' ? {clientX: g.getBoundingClientRect().left + slot / 2, clientY: g.getBoundingClientRect().top + 40} : ev;
      showTip(pt, `${MES[d.m]} 2026 · ${d.asig} asignados`, SERIES_A.map(s => ({name: s.name, value: f0.format(d[s.k]), color: s.color})), 'Clic en un segmento: filtra mes y estado · clic fuera: solo el mes');
    };
    hit.addEventListener('pointermove', show); hit.addEventListener('pointerleave', hideTip);
    hit.addEventListener('click', ev => pick(segAt(ev)));
    g.addEventListener('focus', show); g.addEventListener('blur', hideTip);
    g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(null); } });
    svg.append(g);
  });
  if (data.every(d => d.asig === 0)) { const t = svgEl('text', {x: (ml + W - mr) / 2, y: H / 2, 'text-anchor': 'middle'}); t.textContent = 'Sin proyectos para estos filtros'; t.style.fontSize = '12.5px'; svg.append(t); }
  const legend = el('div', {class: 'legend'}, ...SERIES_A.map(s => { const sw = el('span', {class: 'sw'}); sw.style.background = s.color; return el('span', {}, sw, s.name); }));
  host.replaceChildren(legend, svg, detailsTable('A', ['Mes', 'Asignados', 'Cerrados', 'No Cliente', 'En implementación'],
    data.map(d => el('tr', {}, el('td', {class: 'l'}, MES[d.m]), ...[d.asig, d.cer, d.nc, d.imp].map(v => el('td', {}, f0.format(v)))))));
}

// ---------- módulo: líneas de días ----------
const SERIES_B = [
  {k: 'pc', name: 'Promedio Cierre Efectivo', color: 'var(--series-6)'},
  {k: 'pp', name: 'Promedio Cierre Proyectado', color: 'var(--series-1)'}
];
function renderB(host) {
  const rows = slice(['mes']), months = monthsInPeriod();
  const data = months.map(m => ({m, ...metrics(rows.filter(r => r.m === m))}));
  const W = Math.max(host.clientWidth, 320), H = 232, ml = 30, mr = 36, mt = 16, mb = 22;
  const svg = svgEl('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Líneas de días promedio de cierre por mes de asignación. Clic en un mes para filtrar.'});
  const {max, step} = niceMax(Math.max(1, ...REFS, ...data.flatMap(d => [d.pc, d.pp]).filter(v => v != null))), y = v => mt + (H - mt - mb) * (1 - v / max);
  const slot = (W - ml - mr) / Math.max(1, data.length), cx = i => ml + slot * i + slot / 2;
  data.forEach((d, i) => { if (state.mes === d.m) svg.append(svgEl('rect', {x: cx(i) - slot / 2, y: mt, width: slot, height: H - mt - mb, fill: 'var(--sel)'})); });
  for (let v = 0; v <= max + 1e-9; v += step) {
    svg.append(svgEl('line', {x1: ml, x2: W - mr, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1}));
    const t = svgEl('text', {x: ml - 5, y: y(v) + 3.5, 'text-anchor': 'end'}); t.textContent = f0.format(v); svg.append(t);
  }
  REFS.forEach(v => { svg.append(svgEl('line', {x1: ml, x2: W - mr, y1: y(v), y2: y(v), stroke: 'var(--axis)', 'stroke-width': 1})); const t = svgEl('text', {x: W - mr + 4, y: y(v) + 3.5}); t.textContent = v + ' d'; svg.append(t); });
  data.forEach((d, i) => { const t = svgEl('text', {x: cx(i), y: H - 6, 'text-anchor': 'middle'}); t.textContent = MES[d.m]; if (state.mes === d.m) t.style.fontWeight = '700'; svg.append(t); });
  SERIES_B.forEach(s => {
    let path = '', pen = false, last = null;
    data.forEach((d, i) => { const v = d[s.k]; if (v == null) { pen = false; return; } path += (pen ? 'L' : 'M') + cx(i) + ',' + y(v); pen = true; last = i; });
    const p = svgEl('path', {d: path, fill: 'none', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}); p.style.stroke = s.color; svg.append(p);
    data.forEach((d, i) => {
      const v = d[s.k]; if (v == null) return;
      if (data.length > 4 && i !== last && state.mes !== d.m) return;
      const dot = svgEl('circle', {cx: cx(i), cy: y(v), r: state.mes === d.m ? 5 : 4, 'stroke-width': 2}); dot.style.fill = s.color; dot.style.stroke = 'var(--surface-1)'; svg.append(dot);
      if (s.k === 'pc' && d.pp != null && Math.abs(d.pp - v) < 0.5) return;
      const t = svgEl('text', {x: cx(i), y: (s.k === 'pc' && y(v) + 16 < H - mb - 4) ? y(v) + 16 : y(v) - 8, 'text-anchor': 'middle'}); t.textContent = f0.format(v); svg.append(t);
    });
  });
  const cross = svgEl('line', {y1: mt, y2: H - mb, stroke: 'var(--axis)', 'stroke-width': 1, visibility: 'hidden'}); svg.append(cross);
  const hit = svgEl('rect', {x: ml, y: mt, width: W - ml - mr, height: H - mt - mb, fill: 'transparent', class: 'clk'}); svg.append(hit);
  const idx = ev => { const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) * (W / r.width); return Math.max(0, Math.min(data.length - 1, Math.floor((sx - ml) / slot))); };
  hit.addEventListener('pointermove', ev => {
    const i = idx(ev), d = data[i]; cross.setAttribute('x1', cx(i)); cross.setAttribute('x2', cx(i)); cross.setAttribute('visibility', 'visible');
    showTip(ev, `${MES[d.m]} 2026 · ${d.asig} asignados`, SERIES_B.map(s => ({name: s.name, value: d[s.k] == null ? '—' : f1.format(d[s.k]) + ' d', color: s.color, line: true})), 'Clic: filtrar este mes');
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
  hit.addEventListener('click', ev => { const m = data[idx(ev)].m; setF({mes: state.mes === m ? null : m}); });
  if (data.every(d => d.asig === 0)) { const t = svgEl('text', {x: (ml + W - mr) / 2, y: H / 2, 'text-anchor': 'middle'}); t.textContent = 'Sin proyectos para estos filtros'; t.style.fontSize = '12.5px'; svg.append(t); }
  const legend = el('div', {class: 'legend'}, ...SERIES_B.map(s => { const k = el('span', {class: 'lk'}); k.style.borderTopColor = s.color; return el('span', {}, k, s.name); }));
  host.replaceChildren(legend, svg, detailsTable('B', ['Mes', 'Cierre efectivo (días)', 'Cierre proyectado (días)'],
    data.map(d => el('tr', {}, el('td', {class: 'l'}, MES[d.m]), el('td', {}, num(d.pc)), el('td', {}, num(d.pp))))));
}

// ---------- módulo: tabla de conversión ----------
const COLS = [
  {k: 'asig', l: 'Proy. asignados', g: 'Operatividad', f: m => f0.format(m.asig)},
  {k: 'cer', l: 'Proy. cerrados', g: 'Operatividad', f: m => f0.format(m.cer)},
  {k: 'mrrCer', l: 'MRR cerrados', g: 'Operatividad', f: m => m.mrrCer ? num(m.mrrCer) : '—'},
  {k: 'conv', l: '% Conversión', g: 'Operatividad', f: m => pct(m.conv), delta: 'conv', heat: true},
  {k: 'meta', l: 'Meta', g: 'Operatividad', f: () => pct(META.op, 0), nosort: true},
  {k: 'brecha', l: 'Brecha', g: 'Operatividad', f: m => m.brecha == null ? '—' : pp(m.brecha)},
  {k: 'nc', l: 'Proy. No Cliente', g: 'No Cliente', f: m => f0.format(m.nc)},
  {k: 'mrrRiesgo', l: 'MRR Riesgo', g: 'No Cliente', f: m => m.mrrRiesgo ? num(m.mrrRiesgo) : '—'},
  {k: 'pnc', l: '% No Cliente', g: 'No Cliente', f: m => pct(m.pnc), delta: 'pnc', heat: 'bad'},
  {k: 'tope', l: 'Tope', g: 'No Cliente', f: () => pct(META.nc, 0), nosort: true},
  {k: 'imp', l: 'En implementación', g: 'Implementación', f: m => f0.format(m.imp)},
  {k: 'pimp', l: '% En impl.', g: 'Implementación', f: m => pct(m.pimp)},
  {k: 'pot', l: 'Potencial máx. cierre', g: 'Implementación', f: m => pct(m.pot)},
  {k: 'estado', l: 'Estado', g: 'Implementación', f: null},
  {k: 'pc', l: 'Prom. cierre (d)', g: 'Días', f: m => num(m.pc)},
  {k: 'pp', l: 'Prom. cierre proy. (d)', g: 'Días', f: m => num(m.pp)}
];
const ESTADO_ICON = {'Cumple': ['ok', '✓'], 'Meta Alcanzable': ['mid', '◆'], 'Crítico': ['bad', '▲']};
const estadoCell = m => { if (!m.estado) return '—'; const [c, i] = ESTADO_ICON[m.estado]; return el('span', {class: 'est'}, el('i', {class: c, 'aria-hidden': 'true'}, i), m.estado); };
const heatBg = (v, kind) => v == null ? '' : `rgba(var(${kind === 'bad' ? '--rgb-r' : '--rgb-g'}),${(0.06 + Math.min(0.5, kind === 'bad' ? v : v * 0.5) * 0.6).toFixed(3)})`;
const GTINT = {'Operatividad': 'g', 'No Cliente': 'r', 'Implementación': 'b'};
const GLINE = {'Operatividad': '--series-6', 'No Cliente': '--series-8', 'Implementación': '--series-1', 'Días': '--axis'};
function renderT(host) {
  const pq = prevQs(), base = slice(['cons']);
  const groups = {}; base.forEach(r => (groups[r.co] = groups[r.co] || []).push(r));
  let list = Object.keys(groups).map(c => ({name: c, m: metrics(groups[c])}));
  state.cons.forEach(c => { if (!groups[c]) list.push({name: c, m: metrics([])}); });      // consultor sin proyectos en el período: igual aparece, con guiones
  if (state.cons.length && !state.compare) list = list.filter(x => state.cons.includes(x.name));
  const key = state.sort.k;
  list.sort((a, b) => {
    const va = key === 'name' ? a.name : a.m[key], vb = key === 'name' ? b.name : b.m[key];
    if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
    return (typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb) * state.sort.dir;
  });
  const hasPrev = !!pq;
  const prevOf = cons => hasPrev ? metrics(D.filter(r => pq.includes(r.q) && (cons === null || r.co === cons))) : null;
  const gspan = []; COLS.forEach(c => { const l = gspan[gspan.length - 1]; if (l && l.g === c.g) l.n++; else gspan.push({g: c.g, n: 1}); });
  const mkTh = (label, k, left) => el('th', {class: left ? 'name l' : '', 'aria-sort': state.sort.k === k ? (state.sort.dir > 0 ? 'ascending' : 'descending') : 'none'},
    el('button', {type: 'button', 'data-k': k}, label, el('span', {'aria-hidden': 'true'}, state.sort.k === k ? (state.sort.dir > 0 ? '▲' : '▼') : '')));
  const mkRow = (name, m, cons, isTotal) => {
    const prev = prevOf(cons), sel = !isTotal && state.cons.includes(name);
    const tr = el('tr', {class: isTotal ? 'total' : 'click' + (sel ? ' sel' : ''), tabindex: isTotal ? null : 0, title: isTotal ? null : 'Clic: filtrar por este consultor'}, el('td', {class: 'name l'}, name));
    if (!isTotal) {
      tr.addEventListener('click', () => setF({cons: state.cons.includes(name) ? state.cons.filter(c => c !== name) : [...state.cons, name]}));
      tr.addEventListener('keydown', ev => { if (ev.key === 'Enter') tr.click(); });
    }
    COLS.forEach(c => {
      const td = el('td', {});
      if (c.k === 'estado') td.append(estadoCell(m));
      else {
        td.append(c.f(m));
        if (!isTotal && GTINT[c.g]) td.style.background = `rgba(var(--rgb-${GTINT[c.g]}),0.05)`;
        if (c.heat && !isTotal && m[c.k] != null) td.style.background = heatBg(m[c.k], c.heat);
        if (c.k === 'pnc' && m.pnc != null && m.pnc > META.nc) { td.style.color = 'var(--delta-bad)'; td.style.fontWeight = '600'; td.title = 'Supera el tope de No Cliente (' + pct(META.nc, 0) + ')'; }
        if (c.delta && hasPrev && prev && prev.asig > 0 && m[c.delta] != null && prev[c.delta] != null) {
          const dv = m[c.delta] - prev[c.delta], good = c.delta === 'conv' ? dv >= 0 : dv <= 0, flat = Math.abs(dv) < 0.0005;
          td.append(el('span', {class: 'dl ' + (flat ? 'muted' : (good ? 'up' : 'dn'))}, (flat ? '= ' : (dv > 0 ? '▲' : '▼')) + pp(dv)));
        }
      }
      tr.append(td);
    });
    return tr;
  };
  const filtroTxt = state.mes != null || state.est || state.etapa ? ' · con filtros activos' : '';
  const wrap = el('div', {class: 'tbl-wrap'}, el('table', {},
    el('thead', {}, el('tr', {}, el('th', {class: 'name l'}, ''), ...gspan.map(s => { const th = el('th', {class: 'grp', colspan: s.n}, s.g); th.style.boxShadow = `inset 0 -3px 0 var(${GLINE[s.g]})`; return th; })),
      el('tr', {class: 'hdr2'}, mkTh('Consultor', 'name', true), ...COLS.map(c => c.nosort ? el('th', {}, c.l) : mkTh(c.l, c.k)))),
    el('tbody', {}, ...list.map(x => mkRow(x.name, x.m, x.name, false)), mkRow(state.cons.length && !state.compare ? 'Total equipo (referencia)' : 'Total equipo', metrics(base), null, true))));
  wrap.querySelectorAll('th button').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.k; state.sort = {k, dir: state.sort.k === k ? -state.sort.dir : (k === 'name' ? 1 : -1)}; renderT(host);
  }));
  const hasDelta = hasPrev ? ` Las flechas comparan con ${prevLabel()}.` : '';
  let bar = null;
  if (state.cons.length) {
    const chk = el('input', {type: 'checkbox'}); chk.checked = state.compare;
    chk.addEventListener('change', () => setF({compare: chk.checked}));
    bar = el('label', {class: 'chk', style: 'margin-bottom:5px'}, chk, 'Comparar con todo el equipo');
  }
  const faltan = state.cons.filter(c => !groups[c]);
  const sinProy = faltan.length ? ` ${faltan.join(', ')} no tiene proyectos creados en ${periodLabel()} con los filtros actuales.` : '';
  host.replaceChildren(...(bar ? [bar] : []), wrap, el('div', {class: 'note'},
    `Clic en una fila para filtrar por consultor. Cumple: % Conversión ≥ ${pct(META.op, 0)}; Crítico: potencial máximo bajo ${pct(META.op, 0)}; si no, Meta Alcanzable. Cerrado = con Fin_Imp y no «No Cliente», o etapa Nativos Digitales / TAM Incubación. «Consultoría PYME» agrupa al equipo anterior, igual que QuickSight. Cierre proyectado usa ${fmtDate(CORTE)} para los abiertos.` + hasDelta + filtroTxt + sinProy));
}

// ---------- módulo: cohorte ----------
const GCOL = {FRIO: 'n', HOT: 'g', RIESGO: 'r', TIBIO: 'b', OTRAS: 'n'};   // cierre = verde · bajas/riesgo = rojo · implementación = azul · frío = gris
const COHORT = [
  ['FRIO', ['Agendado', 'Por Agendar', 'Por Asignar']],
  ['HOT', ['Candidato a Cliente', 'Nativos Digitales', 'OT Cerrada', 'Proyección a Cierre', 'TAM Incubación']],
  ['RIESGO', ['Cliente en Riesgo', 'No Cliente']],
  ['TIBIO', ['Avanzando', 'Onboarding Listo', 'Parametrización']]
];
function renderC(host) {
  const rows = slice(['mes', 'etapa']), months = monthsInPeriod();
  const cnt = (etapas, m) => rows.filter(r => etapas.includes(r.e) && (m == null || r.m === m)).length;
  const present = new Set(D.map(r => r.e)), known = new Set(COHORT.flatMap(g => g[1]));
  const groups = COHORT.map(([g, es]) => [g, es.filter(e => present.has(e))]);
  const otras = [...present].filter(e => !known.has(e)); if (otras.length) groups.push(['OTRAS', otras]);
  let maxCell = 1; groups.forEach(([, es]) => es.forEach(e => months.forEach(m => { maxCell = Math.max(maxCell, cnt([e], m)); })));
  const qs = []; months.forEach(m => { const q = Math.floor(m / 3) + 1, l = qs[qs.length - 1]; if (l && l.q === q) l.n++; else qs.push({q, n: 1}); });
  const selE = e => state.etapa && state.etapa.list.includes(e);
  const setEtapa = (label, list, mes) => {
    const ne = {label, list};
    if (mes === undefined) setF({etapa: sameEtapa(state.etapa, ne) ? null : ne, sinMotivo: false});
    else setF(sameEtapa(state.etapa, ne) && state.mes === mes ? {etapa: null, mes: null, sinMotivo: false} : {etapa: ne, mes, sinMotivo: false});
  };
  const cell = (v, e, m, etapas, label, col) => {
    const td = el('td', {class: 'num' + (state.etapa && etapas.every(x => selE(x)) && (state.mes == null ? false : state.mes === m) ? ' selc' : ''), title: `${label}${m != null ? ' · ' + MES[m] : ' · total'}: clic para filtrar`}, v ? f0.format(v) : '');
    if (e && m != null && v) td.style.background = `rgba(var(--rgb-${col}),${(0.08 + 0.5 * v / maxCell).toFixed(3)})`;
    td.addEventListener('click', () => { if (m == null) setEtapa(label, etapas); else setEtapa(label, etapas, m); });
    return td;
  };
  const body = [];
  groups.forEach(([g, es]) => {
    const gsel = state.etapa && state.etapa.label === 'Grupo ' + g;
    const dot = el('span', {class: 'dot'}); dot.style.background = `rgb(var(--rgb-${GCOL[g]}))`;
    const tg = el('tr', {class: 'g' + (gsel ? ' rsel' : '')}, el('td', {class: 'name l lab', title: 'Clic: filtrar todo el grupo'}, dot, g));
    tg.firstChild.addEventListener('click', () => setEtapa('Grupo ' + g, es));
    tg.append(...months.map(m => cell(cnt(es, m), false, m, es, 'Grupo ' + g, GCOL[g])), cell(cnt(es, null), false, null, es, 'Grupo ' + g, GCOL[g]));
    body.push(tg);
    es.forEach(e => {
      const tr = el('tr', {class: selE(e) && state.etapa.label === e ? 'rsel' : ''}, el('td', {class: 'name l lab ind', title: 'Clic: filtrar esta etapa'}, e));
      tr.firstChild.addEventListener('click', () => setEtapa(e, [e]));
      tr.append(...months.map(m => cell(cnt([e], m), true, m, [e], e, GCOL[g])), cell(cnt([e], null), false, null, [e], e, GCOL[g]));
      body.push(tr);
    });
  });
  host.replaceChildren(el('div', {class: 'tbl-wrap'}, el('table', {class: 'cohort'},
    el('thead', {}, el('tr', {}, el('th', {class: 'name l'}, ''), ...qs.map(x => el('th', {class: 'grp', colspan: x.n}, `Q${x.q}' 2026`)), el('th', {class: 'grp'}, '')),
      el('tr', {class: 'hdr2'}, el('th', {class: 'name l'}, 'Etapa'), ...months.map(m => el('th', {class: state.mes === m ? 'csel' : ''}, MES[m])), el('th', {}, 'Total'))),
    el('tbody', {}, ...body))));
}

// ---------- módulo: detalle de proyectos ----------
const DCOLS = [
  {k: 'id', l: 'ProcessID', v: r => r.id, f: r => String(r.id), left: true},
  {k: 'c', l: 'Creación', v: r => r.c, f: r => fmtDate(r.c), left: true},
  {k: 'f', l: 'Fin_Imp', v: r => r.f || '', f: r => fmtDate(r.f), left: true},
  {k: 'e', l: 'Etapa', v: r => r.e, f: r => r.e, left: true},
  {k: 'est', l: 'Estado', v: r => r.est, f: r => EST[r.est], left: true},
  {k: 'mrr', l: 'MRR', v: r => r.mrr, f: r => r.mrr == null ? '—' : num(r.mrr)},
  {k: 'ej', l: 'Ejecutivo', v: r => r.ej, f: r => r.ej, left: true},
  {k: 'dias', l: 'Días', v: r => r.dias, f: r => r.dias == null ? '—' : f0.format(r.dias)},
  {k: 'mo', l: 'Motivo de riesgo', v: r => r.mo || '', f: r => r.mo || '—', left: true},
  {k: 'ca', l: 'Calce', v: r => r.ca || '', f: r => r.ca || '—', left: true},
  {k: 'emp', l: 'Empresa', v: r => r.emp || '', f: r => r.emp || '—', left: true},
  {k: 'rut', l: 'RUT', v: r => r.rut || '', f: r => r.rut || '—', left: true},
  {k: 'vn', l: 'Ej VN', v: r => r.vn || '', f: r => r.vn || '—', left: true}
];
const ESTVAR = {cer: '--series-6', nc: '--series-8', imp: '--series-1'};
function estTag(k) { const d = el('span', {class: 'dot'}); d.style.background = `var(${ESTVAR[k]})`; return el('span', {}, d, EST[k]); }
function detailRows() {
  const s = state.search.trim().toLowerCase();
  let rows = slice();
  if (s) rows = rows.filter(r => [r.id, r.emp, r.rut, r.ej, r.e, r.mo, r.vn].join(' ').toLowerCase().includes(s));
  const c = DCOLS.find(x => x.k === state.dsort.k) || DCOLS[1];
  return rows.slice().sort((a, b) => { const va = c.v(a), vb = c.v(b); if (va == null) return 1; if (vb == null) return -1; return (typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb) * state.dsort.dir; });
}
function renderD(host) {
  let tool = host.querySelector('.dtool');
  if (!tool) {
    const inp = el('input', {type: 'search', placeholder: 'Buscar empresa, RUT, ID, ejecutivo…', 'aria-label': 'Buscar en el detalle'});
    inp.addEventListener('input', () => { state.search = inp.value; state.page = 1; renderDBody(host); });
    const csv = el('button', {class: 'btn', type: 'button'}, 'Exportar CSV');
    csv.addEventListener('click', exportCSV);
    tool = el('div', {class: 'dtool'}, inp, el('span', {class: 'hint', id: 'dsum'}), csv);
    host.replaceChildren(tool, el('div', {id: 'dbody'}));
  }
  renderDBody(host);
}
function renderDBody(host) {
  const rows = detailRows(), PAGE = 40, shown = rows.slice(0, PAGE * state.page);
  const mrr = rows.reduce((s, r) => s + (r.mrr || 0), 0);
  host.querySelector('#dsum').textContent = `${f0.format(rows.length)} proyectos · MRR ${num(mrr, 1)}`;
  const th = DCOLS.map(c => el('th', {class: c.left ? 'l' : '', 'aria-sort': state.dsort.k === c.k ? (state.dsort.dir > 0 ? 'ascending' : 'descending') : 'none'},
    el('button', {type: 'button', 'data-k': c.k}, c.l, el('span', {'aria-hidden': 'true'}, state.dsort.k === c.k ? (state.dsort.dir > 0 ? '▲' : '▼') : ''))));
  const tbl = el('div', {class: 'tbl-wrap'}, el('table', {}, el('thead', {}, el('tr', {}, ...th)),
    el('tbody', {}, ...(shown.length ? shown.map(r => el('tr', {}, ...DCOLS.map(c => el('td', {class: c.left ? 'l' : ''}, c.k === 'est' ? estTag(r.est) : c.f(r))))) : [el('tr', {}, el('td', {class: 'l muted', colspan: DCOLS.length}, 'Sin proyectos para estos filtros.'))]))));
  tbl.querySelectorAll('th button').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.k; state.dsort = {k, dir: state.dsort.k === k ? -state.dsort.dir : 1}; renderDBody(host);
  }));
  const parts = [tbl];
  if (rows.length > shown.length) {
    const more = el('button', {class: 'btn', type: 'button', style: 'margin-top:6px'}, `Mostrar más (${f0.format(rows.length - shown.length)} restantes)`);
    more.addEventListener('click', () => { state.page++; renderDBody(host); }); parts.push(more);
  }
  host.querySelector('#dbody').replaceChildren(...parts);
}
function exportCSV() {
  const q = v => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = detailRows();
  const csv = [DCOLS.map(c => c.l).join(';'), ...rows.map(r => DCOLS.map(c => q(c.k === 'mrr' ? (r.mrr == null ? '' : String(r.mrr).replace('.', ',')) : (c.f(r) === '—' ? '' : c.f(r)))).join(';'))].join('\n');
  const a = el('a', {href: URL.createObjectURL(new Blob(['﻿' + csv], {type: 'text/csv;charset=utf-8'})), download: 'detalle_proyectos.csv'});
  document.body.append(a); a.click(); a.remove();
}

/* ============================================================
   MÓDULOS. Para agregar un gráfico o tabla nuevo:
   1) escribe una función render(host) que dibuje en `host` usando slice([...]) como fuente de datos
      (en la lista pasa los filtros que ese gráfico origina, para que muestre contexto y resalte la selección);
   2) agrega una línea acá con su id, título y ancho (span de 1 a 12 columnas).
   ============================================================ */
// ---------- reuniones ----------
const MEET = DATA.meetings || [], HAS_MEET = MEET.length > 0;
const projById = new Map(D.map(r => [r.id, r]));
D.forEach(r => { r.reu = []; });
MEET.forEach(([pid, d, ej]) => { const r = projById.get(pid); if (r) r.reu.push({t: Date.parse(d), d, ej}); });
D.forEach(r => { r.reu.sort((x, y) => x.t - y.t); r.nreu = r.reu.length; r.t1 = r.nreu ? r.reu[0].t : null; r.tu = r.nreu ? r.reu[r.nreu - 1].t : null; });
const maxMeetMonth = MEET.length ? Math.max(...MEET.map(m => +m[1].slice(5, 7) - 1)) : 0;
const daysBetween = (t0, t1) => Math.round((t1 - t0) / DAY);

/* Gráfico de barras genérico: items [{l, v, color, rows?}] */
function renderBars(host, items, opt = {}) {
  const W = Math.max(host.clientWidth, 320), H = 210, ml = 34, mr = 6, mt = 20, mb = 24;
  const fmt = opt.fmt || (v => f0.format(v));
  const {max, step} = niceMax(Math.max(opt.min || 0, ...items.map(i => i.v || 0)) || 1), y = v => mt + (H - mt - mb) * (1 - v / max);
  const svg = svgEl('svg', {viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opt.label || 'Gráfico de barras'});
  for (let v = 0; v <= max + 1e-9; v += step) {
    svg.append(svgEl('line', {x1: ml, x2: W - mr, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1}));
    const t = svgEl('text', {x: ml - 5, y: y(v) + 3.5, 'text-anchor': 'end'}); t.textContent = fmt(v); svg.append(t);
  }
  const slot = (W - ml - mr) / Math.max(1, items.length), bw = Math.min(46, slot * 0.64);
  items.forEach((it, i) => {
    const cx = ml + slot * (i + 0.5), v = it.v || 0, top = y(v), col = it.color || 'var(--series-1)';
    const g = svgEl('g', {tabindex: 0, role: 'img', 'aria-label': `${it.l}: ${fmt(v)}`});
    if (v > 0) { const bar = svgEl('path', {d: topRounded(cx - bw / 2, top, bw, y(0) - top, 4)}); bar.style.fill = col; g.append(bar);
      const vt = svgEl('text', {x: cx, y: top - 5, 'text-anchor': 'middle'}); vt.style.fontWeight = '600'; vt.style.fill = 'var(--text-primary)'; vt.textContent = fmt(v); g.append(vt); }
    const xl = svgEl('text', {x: cx, y: H - 6, 'text-anchor': 'middle'}); xl.textContent = it.l; g.append(xl);
    const hit = svgEl('rect', {x: cx - slot / 2, y: mt, width: slot, height: H - mt - mb, fill: 'transparent'}); g.append(hit);
    const show = ev => showTip(ev.type === 'focus' ? {clientX: g.getBoundingClientRect().left + slot / 2, clientY: g.getBoundingClientRect().top + 40} : ev, it.l,
      it.rows || [{name: opt.name || 'Valor', value: fmt(v), color: col}]);
    g.addEventListener('pointermove', show); g.addEventListener('pointerleave', hideTip); g.addEventListener('focus', show); g.addEventListener('blur', hideTip);
    svg.append(g);
  });
  host.replaceChildren(svg);
}
const emptyNote = txt => el('div', {class: 'note'}, txt);
const tableWrap = (head, body) => el('div', {class: 'tbl-wrap'}, el('table', {}, el('thead', {}, head), el('tbody', {}, ...body)));
const th = (t, l) => el('th', {class: l ? 'l' : ''}, t), td = (t, l) => el('td', {class: l ? 'l' : ''}, t);
const bucketize = (vals, defs) => defs.map(d => ({l: d.l, color: d.color, n: vals.filter(v => v != null && v >= d.a && v <= d.b).length}));

// 1) Reuniones por mes
function renderR1(host) {
  const cnt = Array(maxMeetMonth + 1).fill(0);
  slice().forEach(r => r.reu.forEach(m => { const k = +m.d.slice(5, 7) - 1; if (k <= maxMeetMonth) cnt[k]++; }));
  renderBars(host, cnt.map((v, k) => ({l: MES[k], v})), {name: 'Reuniones efectivas', label: 'Reuniones efectivas por mes'});
  host.append(el('div', {class: 'note'}, 'Cuenta reuniones efectivas de los proyectos según los filtros activos, por el mes en que ocurrió la reunión.'));
}
// 2) Reuniones por consultor
function renderR2(host) {
  const g = {};
  slice().forEach(r => r.reu.forEach(m => { const k = m.ej || '—'; const o = g[k] || (g[k] = {n: 0, p: new Set()}); o.n++; o.p.add(r.id); }));
  const list = Object.entries(g).map(([k, o]) => ({k, n: o.n, p: o.p.size})).sort((x, y) => y.n - x.n);
  if (!list.length) { host.replaceChildren(emptyNote('Sin reuniones con los filtros actuales.')); return; }
  const tot = list.reduce((s, x) => s + x.n, 0), tp = new Set(); slice().forEach(r => { if (r.nreu) tp.add(r.id); });
  const mx = Math.max(...list.map(x => x.n));
  const row = (k, n, p, bar, total) => el('tr', {class: total ? 'total' : ''}, td(k, true), td(f0.format(n)),
    el('td', {class: 'l', style: 'width:32%'}, bar ? el('div', {class: 'ibar'}, el('i', {style: `width:${(n / mx * 100).toFixed(1)}%`})) : ''), td(f0.format(p)), td(num(p ? n / p : null, 1)));
  host.replaceChildren(tableWrap(el('tr', {}, th('Consultor', true), th('Reuniones'), th('', true), th('Proyectos'), th('Reun. por proyecto')),
    [...list.map(x => row(x.k, x.n, x.p, true)), row('Total', tot, tp.size, false, true)]),
    el('div', {class: 'note'}, 'Consultor = quien realizó la reunión. «Proyectos» = proyectos distintos en los que tuvo al menos una reunión.'));
}
// 3) Conversión según reuniones por proyecto
const TRAMOS = [{l: '0', a: 0, b: 0}, {l: '1–3', a: 1, b: 3}, {l: '4–6', a: 4, b: 6}, {l: '7–9', a: 7, b: 9}, {l: '10+', a: 10, b: 1e9}];
function renderR3(host) {
  const rows = slice();
  const data = TRAMOS.map(t => { const rs = rows.filter(r => r.nreu >= t.a && r.nreu <= t.b); return {t, rs, m: metrics(rs)}; });
  renderBars(host, data.map(d => ({l: d.t.l + ' reun.', v: d.m.conv, color: 'var(--series-6)', rows: [
    {name: '% Conversión', value: pct(d.m.conv, 1), color: 'var(--series-6)'}, {name: 'Proyectos', value: f0.format(d.m.asig), color: 'var(--axis)'},
    {name: 'Cerrados', value: f0.format(d.m.cer), color: 'var(--axis)'}]})), {fmt: v => pct(v, 0), min: 0.5, name: '% Conversión', label: 'Conversión según número de reuniones por proyecto'});
  host.append(detailsTable('r3', ['Reuniones por proyecto', 'Proyectos', 'Cerrados', '% Conversión', '% No Cliente'],
    data.map(d => el('tr', {}, td(d.t.l, true), td(f0.format(d.m.asig)), td(f0.format(d.m.cer)), td(pct(d.m.conv, 1)), td(pct(d.m.pnc, 1))))),
    el('div', {class: 'note'}, 'Ojo: un proyecto cerrado tuvo más tiempo para acumular reuniones, así que parte de la diferencia es antigüedad y no solo gestión.'));
}
// 4) Días hasta la primera reunión
const firstMeetDays = rows => rows.filter(r => !r.nc && r.nreu).map(r => Math.max(0, daysBetween(r.t, r.t1)));
function renderR4(host) {
  const rows = slice().filter(r => !r.nc), dias = firstMeetDays(rows);
  const b = bucketize(dias, [{l: '0–7 d', a: 0, b: 7, color: 'var(--series-6)'}, {l: '8–14 d', a: 8, b: 14, color: 'var(--series-6)'}, {l: '15–30 d', a: 15, b: 30, color: 'var(--warning)'}, {l: '31+ d', a: 31, b: 1e9, color: 'var(--series-8)'}]);
  b.push({l: 'Sin reunión', color: 'var(--series-8)', n: rows.filter(r => !r.nreu).length});
  renderBars(host, b.map(x => ({l: x.l, v: x.n, color: x.color})), {name: 'Proyectos', label: 'Proyectos según días entre creación y primera reunión'});
  host.append(el('div', {class: 'note'}, 'Proyectos que no son No Cliente, por días entre la creación y su primera reunión efectiva.'));
}
// 5) Días desde la última reunión (en implementación)
const lastIso = r => r.nreu ? r.reu[r.nreu - 1].d : '';
const stale = r => r.nreu === 0 || daysBetween(r.tu, tCorte) > 30;
function renderR5(host) {
  const rows = slice().filter(r => r.est === 'imp'), dias = rows.filter(r => r.nreu).map(r => daysBetween(r.tu, tCorte));
  const b = bucketize(dias, [{l: '0–14 d', a: -1e9, b: 14, color: 'var(--series-6)'}, {l: '15–30 d', a: 15, b: 30, color: 'var(--series-6)'}, {l: '31–60 d', a: 31, b: 60, color: 'var(--warning)'}, {l: '61+ d', a: 61, b: 1e9, color: 'var(--series-8)'}]);
  b.push({l: 'Sin reunión', color: 'var(--series-8)', n: rows.filter(r => !r.nreu).length});
  renderBars(host, b.map(x => ({l: x.l, v: x.n, color: x.color})), {name: 'Proyectos', label: 'Proyectos en implementación según días desde su última reunión'});
  const sel = rows.filter(stale), btn = el('button', {class: 'btn', type: 'button', style: 'margin-top:6px'}, `Copiar los ${f0.format(sel.length)} con más de 30 días o sin reunión`);
  btn.addEventListener('click', () => copyRows(btn, sel, {h: 'Última reunión', f: r => r.nreu ? fmtDate(lastIso(r)) : 'Sin reunión'}));
  host.append(el('div', {class: 'note'}, `Proyectos en implementación (no cerrados ni No Cliente), contando días hasta el corte ${fmtDate(CORTE)}.`), btn);
}
// 6) Proyectos sin reuniones
function renderR6(host) {
  const rows = slice().filter(r => !r.nc && r.nreu === 0).sort((x, y) => x.t - y.t);
  if (!rows.length) { host.replaceChildren(emptyNote('Todos los proyectos (salvo No Cliente) tienen al menos una reunión.')); return; }
  const btn = el('button', {class: 'btn', type: 'button', style: 'margin-bottom:6px'}, 'Copiar RUT, Empresa y Consultor');
  btn.addEventListener('click', () => copyRows(btn, rows));
  host.replaceChildren(btn, tableWrap(el('tr', {}, th('Empresa', true), th('RUT', true), th('Consultor', true), th('Etapa', true), th('Creación'), th('Días desde creación')),
    rows.map(r => el('tr', {}, td(r.emp || '—', true), td(r.rut || '—', true), td(r.ej || '—', true), td(r.e || '—', true), td(fmtDate(r.c)), td(f0.format(daysBetween(r.t, tCorte)))))));
}
const REU_MODULES = [
  {id: 'mR1', title: 'Reuniones efectivas por mes', span: 6, sub: () => f0.format(slice().reduce((s, r) => s + r.nreu, 0)) + ' reuniones', render: renderR1},
  {id: 'mR2', title: 'Reuniones por consultor', span: 6, sub: () => 'Según los filtros activos', render: renderR2},
  {id: 'mR3', title: 'Conversión según reuniones por proyecto', span: 6, sub: () => 'Cuántas reuniones tuvo cada proyecto', render: renderR3},
  {id: 'mR4', title: 'Días hasta la primera reunión', span: 6, sub: () => { const d = firstMeetDays(slice().filter(r => !r.nc)); return d.length ? 'Promedio ' + num(mean(d), 1) + ' días' : ''; }, render: renderR4},
  {id: 'mR5', title: 'Días desde la última reunión · en implementación', span: 6, sub: () => 'Corte ' + fmtDate(CORTE), render: renderR5},
  {id: 'mR6', title: 'Proyectos sin reuniones', span: 6, sub: () => f0.format(slice().filter(r => !r.nc && r.nreu === 0).length) + ' proyectos', render: renderR6}
];

const MODULES = [
  {id: 'mA', title: 'Estado de proyectos por mes de asignación', span: 6, sub: () => periodLabel(), render: renderA},
  {id: 'mB', title: 'Días promedio de cierre por mes de asignación', span: 6, sub: () => 'Proyectos creados ese mes', render: renderB},
  {id: 'mT', title: 'Conversión por consultor – Embudo Consultoría PYME', span: 12, sub: () => periodLabel() + ' · por fecha de creación', render: renderT},
  {id: 'mC', title: 'Cohorte por mes de creación y etapa', span: 12, sub: () => 'Proyectos únicos · clic en etapa o celda para filtrar', render: renderC},
  ...(HAS_MEET ? REU_MODULES : []),
  {id: 'detalle', title: 'Detalle de proyectos', span: 12, sub: () => 'Según los filtros activos', render: renderD}
];
function toggleMax(sec) {
  const on = sec.classList.toggle('max'), b = sec.querySelector('.xbtn');
  b.textContent = on ? '✕' : '⤢'; b.title = on ? 'Cerrar (Esc)' : 'Maximizar';
  document.body.style.overflow = on ? 'hidden' : ''; requestAnimationFrame(renderAll);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const s = document.querySelector('.card.max'); if (s) toggleMax(s); } });
function mountModules() {
  const grid = document.getElementById('grid');
  MODULES.forEach(m => {
    m.subEl = el('span', {class: 'sub'}); m.body = el('div', {class: 'mbody'});
    const xb = el('button', {class: 'xbtn', type: 'button', title: 'Maximizar', 'aria-label': 'Maximizar ' + m.title}, '⤢');
    const sec = el('section', {class: 'card', id: m.id, 'aria-label': m.title}, el('div', {class: 'card-h'}, el('h2', {}, m.title), el('span', {class: 'card-r'}, m.subEl, xb)), m.body);
    xb.addEventListener('click', () => toggleMax(sec));
    sec.style.gridColumn = `span ${m.span}`; grid.append(sec);
  });
}

// ---------- tarjetas, chips y control ----------
function renderTiles() {
  const pq = prevQs(), rows = slice(), m = metrics(rows);
  const prev = (pq && !state.mes && !state.est && !state.etapa) ? metrics(D.filter(r => pq.includes(r.q) && (!state.cons.length || state.cons.includes(r.co)))) : null;
  const dtxt = (cur, pv, upGood) => {
    if (!prev || prev.asig === 0 || cur == null || pv == null) return el('span', {}, ' ');
    const dv = cur - pv, good = upGood ? dv >= 0 : dv <= 0, flat = Math.abs(dv) < 0.0005;
    return el('span', {class: flat ? 'muted' : (good ? 'up' : 'dn')}, (flat ? '= ' : (dv > 0 ? '▲ ' : '▼ ')) + pp(dv) + ' vs ' + prevLabel());
  };
  const tile = (l, v, d, acc) => el('div', {class: 'tile', style: `border-top-color:var(${acc || '--grid'})`}, el('div', {class: 'l'}, l), el('div', {class: 'v'}, v), el('div', {class: 'd'}, d));
  document.getElementById('tiles').replaceChildren(
    tile('Proyectos asignados', f0.format(m.asig), prev ? el('span', {class: 'muted'}, `${prevLabel()}: ${f0.format(prev.asig)}`) : el('span', {}, ' '), '--axis'),
    tile('% Conversión', pct(m.conv, 1), dtxt(m.conv, prev && prev.conv, true), '--series-6'),
    tile('% No Cliente', pct(m.pnc, 1), dtxt(m.pnc, prev && prev.pnc, false), '--series-8'),
    tile('MRR proyectos cerrados', m.mrrCer ? num(m.mrrCer, 1) : '—', el('span', {class: 'muted'}, `${f0.format(m.cer)} cerrados · ${f0.format(m.imp)} en impl.`), '--series-6'),
    tile('Promedio cierre (días)', num(m.pc, 1), el('span', {class: 'muted'}, 'Proyectado: ' + num(m.pp, 1)), '--series-6'));
}
function renderChips() {
  const chips = [];
  const add = (label, clear) => { const b = el('button', {type: 'button', 'aria-label': 'Quitar filtro ' + label}, '×'); b.addEventListener('click', clear); chips.push(el('span', {class: 'chip'}, label, b)); };
  if (state.cons.length) add('Consultor: ' + (state.cons.length <= 2 ? state.cons.join(', ') : state.cons.length + ' seleccionados'), () => setF({cons: []}));
  if (state.meses.length) add('Meses: ' + (state.meses.length <= 3 ? state.meses.map(m => MES[m]).join(', ') : state.meses.length + ' seleccionados'), () => setF({meses: []}));
  if (state.mes != null) add('Mes: ' + MES[state.mes], () => setF({mes: null}));
  if (state.est) add('Estado: ' + EST[state.est], () => setF({est: null}));
  if (state.etapa) add('Etapa: ' + state.etapa.label.replace(/^Grupo /, 'grupo '), () => setF({etapa: null, sinMotivo: false}));
  if (state.sinMotivo) add('Sin motivo de riesgo', () => setF({sinMotivo: false}));
  const n = slice().length;
  const box = document.getElementById('chips');
  if (!chips.length) { box.replaceChildren(el('span', {class: 'hint'}, 'Haz clic en una barra, una etapa de la cohorte o un consultor para filtrar todo el tablero.')); return; }
  const clear = el('button', {class: 'btn', type: 'button'}, 'Limpiar filtros');
  clear.addEventListener('click', () => { setF({cons: [], meses: [], mes: null, est: null, etapa: null, sinMotivo: false}); });
  box.replaceChildren(...chips, clear, el('a', {href: '#detalle'}, `Ver ${f0.format(n)} proyectos ↓`));
}
function renderAll() {
  SYNCS.forEach(f => f());
  renderTiles(); renderChips();
  MODULES.forEach(m => {
    try { m.subEl.textContent = m.sub(); m.render(m.body); }
    catch (e) { console.error(m.id, e); m.body.replaceChildren(el('div', {class: 'note'}, 'No se pudo dibujar este módulo: ' + e.message)); }
  });
  document.getElementById('subtitle').textContent = `${D.length} proyectos creados ${fmtDate(D[0].c)} – ${fmtDate(D[D.length - 1].c)} · corte ${fmtDate(CORTE)}`;
}
/* Lista desplegable con casillas (varias opciones). Lista vacía = "Todos" (sin filtro). */
function multiSelect(host, options, get, set) {
  let cleared = false;
  const btn = el('button', {type: 'button', class: 'btn ms-btn', 'aria-haspopup': 'true'});
  const pop = el('div', {class: 'ms-pop', hidden: 'hidden'});
  const bAll = el('button', {type: 'button', class: 'btn'}, 'Todo'), bNone = el('button', {type: 'button', class: 'btn'}, 'Ninguno');
  const boxes = options.map(o => { const cb = el('input', {type: 'checkbox'}); cb.addEventListener('change', onBox); return cb; });
  function onBox() { const sel = options.filter((o, i) => boxes[i].checked).map(o => o.v); cleared = !sel.length; set(sel.length === options.length ? [] : sel); }
  bAll.addEventListener('click', () => { cleared = false; set([]); });
  bNone.addEventListener('click', () => { cleared = true; boxes.forEach(b => { b.checked = false; }); set([]); });
  pop.append(el('div', {class: 'ms-act'}, bAll, bNone), ...options.map((o, i) => el('label', {class: 'ms-opt'}, boxes[i], o.l)));
  host.append(btn, pop);
  btn.addEventListener('click', () => { pop.hidden = !pop.hidden; });
  document.addEventListener('click', e => { if (!host.contains(e.target)) pop.hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') pop.hidden = true; });
  SYNCS.push(() => {
    const cur = get(); if (cleared && cur.length) cleared = false;
    boxes.forEach((b, i) => { b.checked = !cleared && (!cur.length || cur.includes(options[i].v)); });
    btn.textContent = cleared ? 'Ninguno' : !cur.length ? 'Todos' : cur.length === 1 ? String(options.find(o => o.v === cur[0]).l) : cur.length + ' seleccionados';
  });
}
/* Copia al portapapeles (TSV: se pega como tabla en Excel) RUT, Empresa y Consultor */
function copyRows(btn, rows, extra) {
  const head = ['RUT', 'Empresa', 'Consultor', ...(extra ? [extra.h] : [])];
  const txt = head.join('\t') + '\n' + rows.map(r => [r.rut, r.emp, r.ej, ...(extra ? [extra.f(r)] : [])].join('\t')).join('\n');
  const old = btn.textContent, done = m => { btn.textContent = m; setTimeout(() => { btn.textContent = old; }, 2200); };
  if (!rows.length) { done('Sin registros'); return; }
  navigator.clipboard.writeText(txt).then(() => done(`Copiado (${rows.length})`), () => done('No se pudo copiar'));
}
function initControls() {
  const segQ = document.getElementById('segQ');
  const syncQ = () => segQ.querySelectorAll('button').forEach(x => { const v = x.dataset.v; x.setAttribute('aria-pressed', String(v === 'all' ? !state.qs.length : state.qs.includes(+v))); });
  [['all', 'Año 2026'], [1, 'Q1'], [2, 'Q2'], [3, 'Q3'], [4, 'Q4']].forEach(([v, l]) => {
    const b = el('button', {type: 'button', 'data-v': v, title: v === 'all' ? 'Todo el año' : 'Clic para sumar o quitar este trimestre'}, l);
    b.addEventListener('click', () => {
      let qs = v === 'all' ? [] : (state.qs.includes(v) ? state.qs.filter(x => x !== v) : [...state.qs, v].sort((a, b) => a - b));
      if (qs.length === 4) qs = [];
      state.qs = qs; syncQ(); setF({mes: null});
    });
    segQ.append(b);
  });
  syncQ();
  const optM = []; for (let m = 0; m <= maxMonth; m++) optM.push({v: m, l: MES[m][0].toUpperCase() + MES[m].slice(1)});
  multiSelect(document.getElementById('msMes'), optM, () => state.meses, v => setF({meses: v}));
  multiSelect(document.getElementById('msCons'), consultores.map(c => ({v: c, l: c})), () => state.cons, v => setF({cons: v}));



  document.getElementById('copyRiesgo').addEventListener('click', ev => copyRows(ev.currentTarget, slice(['etapa', 'sinMotivo']).filter(r => r.e === 'Cliente en Riesgo' && !r.mo)));
  document.getElementById('btnRiesgo').addEventListener('click', () => {
    const on = state.sinMotivo; setF(on ? {sinMotivo: false, etapa: null} : {sinMotivo: true, etapa: {label: 'Cliente en Riesgo', list: ['Cliente en Riesgo']}, est: null});
  });
  document.getElementById('tex').addEventListener('change', e => setF({tex: e.target.checked}));
  const themeBtn = document.getElementById('theme'), modes = ['auto', 'light', 'dark']; let mi = 0;
  themeBtn.addEventListener('click', () => {
    mi = (mi + 1) % 3; const m = modes[mi];
    if (m === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', m);
    themeBtn.textContent = 'Tema: ' + m; renderAll();
  });
  const wideBtn = document.getElementById('wide'); let full = false;
  try { full = localStorage.getItem('wide') === '1'; } catch (e) {}
  const applyW = () => { document.body.classList.toggle('full', full); wideBtn.textContent = 'Ancho: ' + (full ? 'ventana completa' : 'fijo'); };
  applyW();
  wideBtn.addEventListener('click', () => { full = !full; try { localStorage.setItem('wide', full ? '1' : '0'); } catch (e) {} applyW(); });
  let lastW = 0;
  new ResizeObserver(() => { const w = document.getElementById('grid').clientWidth; if (Math.abs(w - lastW) > 4) { lastW = w; renderAll(); } }).observe(document.getElementById('grid'));
}
mountModules(); initControls(); renderAll();
