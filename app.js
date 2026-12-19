'use strict';
/*
 * Mikibot combat stats. Reads the day files the bot sends (data/, or the demo at ?demo), adds up the days and
 * groups the filters pick, and draws the views. Every number in a day file is a sum, so any period adds up.
 *   data/index.json  the days there are · data/meta.json  names and texts · data/days/YYYY-MM-DD.json  one day
 * A day's groups are split by patch, mode, team size, who (p = players, n = NPC sides) and rank; each group holds
 * per-item arrays in the order of meta.cols (n, w, u, uw, deck, then the engine's counters).
 * All text from the files goes in with textContent (h() below), never as HTML.
 */
(() => {
  const SRC = new URLSearchParams(location.search).has('demo') ? 'demo' : 'data';
  const DAY = 86400000;
  const $ = s => document.querySelector(s);

  /** Build an element. Strings and numbers become text nodes. */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return e;
  }
  const SVG = 'http://www.w3.org/2000/svg';
  function s(tag, attrs) { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); return e; }

  // ── formatting ──────────────────────────────────────────────────────────────
  const int = n => Math.round(n || 0).toLocaleString('en-GB');
  const pct = (p, d = 0) => (p == null || !isFinite(p) ? '·' : `${(p * 100).toFixed(d)}%`);
  const pts = d => (d == null || !isFinite(d) ? '·' : `${d > 0.0005 ? '+' : d < -0.0005 ? '−' : '±'}${Math.abs(d * 100).toFixed(1)}`);
  const ratio = (a, b) => (b ? a / b : null);
  const fix = (x, d = 1) => (x == null || !isFinite(x) ? '·' : x.toFixed(d));
  const dayMs = d => Date.parse(`${d}T00:00:00Z`);
  const addDays = (d, n) => new Date(dayMs(d) + n * DAY).toISOString().slice(0, 10);
  const fmtDay = d => new Date(dayMs(d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekOf = d => addDays(d, -((new Date(dayMs(d)).getUTCDay() + 6) % 7));
  const calendar = (a, b) => { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };

  /** 95% Wilson range for W wins in N. */
  function wilson(W, N, z = 1.96) {
    if (!N) return null;
    const p = W / N, z2 = z * z, d = 1 + z2 / N;
    const c = (p + z2 / (2 * N)) / d, m = (z * Math.sqrt((p * (1 - p)) / N + z2 / (4 * N * N))) / d;
    return { p, lo: Math.max(0, c - m), hi: Math.min(1, c + m) };
  }
  const verdictOf = (ci, N, ref) => (!N ? 'none' : N < META.minSample || ref == null ? 'few' : ci.lo > ref ? 'strong' : ci.hi < ref ? 'weak' : 'even');
  const VERDICT = { strong: '▲ Strong', weak: '▼ Weak', even: '● Even', few: '○ Few', none: '·' };
  const VERDICT_HELP = {
    strong: 'wins more than average, and its 95% range is all above it',
    weak: 'wins less than average, and its 95% range is all below it',
    even: 'its 95% range includes the average: no clear difference',
    few: `under ${'{min}'} sides: too few to tell`, none: 'no data',
  };

  // ── state, kept in the address so a view can be shared ──────────────────────
  const DEF = { tab: 'over', period: '30', mode: 'all', size: 'all', who: 'p', rank: 'all', item: '', sort: 'delta', dir: '-1' };
  let state = readHash();
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1)), st = { ...DEF };
    for (const k of Object.keys(DEF)) if (p.has(k)) st[k] = p.get(k);
    return st;
  }
  function writeHash() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(state)) if (v !== DEF[k]) p.set(k, v);
    const q = p.toString();
    history.replaceState(null, '', `${location.pathname}${location.search}${q ? `#${q}` : ''}`);
  }
  function go(patch) { state = { ...state, ...patch }; writeHash(); render(); }

  // ── data ────────────────────────────────────────────────────────────────────
  let INDEX = null, META = null, C = {};
  const cache = new Map();
  const v = (a, name) => (a && a[C[name]]) || 0;
  async function getJson(url, opts) {
    const r = await fetch(url, opts);
    if (!r.ok) throw Object.assign(new Error(`${url.split('?')[0]}: ${r.status}`), { status: r.status });
    return r.json();
  }
  const fileDays = () => Object.keys(INDEX.days || {}).sort();
  const lastDay = () => { const d = fileDays(); return d.length ? d[d.length - 1] : INDEX.through; };
  const patchOf = () => (state.period.startsWith('patch:') ? state.period.slice(6) : null);

  /** [first, last] calendar day of the period, and the days in it that have a file. */
  function range() {
    const days = fileDays();
    if (!days.length) return { from: null, to: null, days: [] };
    const p = patchOf();
    if (p) { const ds = days.filter(d => (INDEX.days[d].patches || []).includes(p)); return { from: ds[0], to: ds[ds.length - 1], days: ds }; }
    if (state.period === 'all') return { from: days[0], to: days[days.length - 1], days };
    const to = lastDay(), from = addDays(to, -((Number(state.period) || 30) - 1));
    return { from, to, days: days.filter(d => d >= from && d <= to) };
  }
  async function loadDays(days) {
    const tag = encodeURIComponent(INDEX.made || '');
    await Promise.all(days.filter(d => !cache.has(d)).map(async d => cache.set(d, await getJson(`${SRC}/days/${d}.json?v=${tag}`))));
  }
  const matchFight = f => { const p = patchOf(); return (!p || f.patch === p) && (state.mode === 'all' || f.mode === state.mode) && (state.size === 'all' || String(f.size) === state.size); };
  const matchGroup = (g, anyRank = false) => matchFight(g) && g.who === state.who && (anyRank || state.who !== 'p' || state.rank === 'all' || g.rank === state.rank);
  const addArr = (a, b) => { for (let i = 0; i < b.length; i++) a[i] = (a[i] || 0) + (b[i] || 0); return a; };
  const addPairs = (into, obj) => { for (const [k, [n, w]] of Object.entries(obj || {})) { const r = into[k] || (into[k] = [0, 0]); r[0] += n; r[1] += w; } };

  function aggregate({ from, to, days }) {
    const T = { sides: 0, wins: 0, first: [0, 0], turns: 0, winHp: 0, timeouts: 0, tiers: {}, traits: {}, personas: {}, items: {} };
    const F = { n: 0, decided: 0, firstWon: 0, rounds: 0, staked: 0, ends: {} };
    const byRank = {}, perDay = new Map();
    for (const d of days) {
      const file = cache.get(d), pd = { day: d, pvp: 0, npc: 0, players: file.players || 0 };
      for (const f of file.fights) {
        if (!matchFight(f)) continue;
        F.n += f.n; F.decided += f.decided; F.firstWon += f.firstWon; F.rounds += f.rounds; F.staked += f.staked || 0;
        for (const [k, n] of Object.entries(f.ends || {})) F.ends[k] = (F.ends[k] || 0) + n;
        pd[f.mode] = (pd[f.mode] || 0) + f.n;
      }
      for (const g of file.groups) {
        if (matchGroup(g)) {
          T.sides += g.sides; T.wins += g.wins; T.first[0] += g.first[0]; T.first[1] += g.first[1];
          T.turns += g.turns; T.winHp += g.winHp; T.timeouts += g.timeouts;
          addPairs(T.tiers, g.tiers); addPairs(T.traits, g.traits); addPairs(T.personas, g.personas);
          for (const [k, a] of Object.entries(g.items)) T.items[k] = addArr(T.items[k] || [], a);
        }
        if (g.who === 'p' && matchGroup(g, true)) { const r = byRank[g.rank] || (byRank[g.rank] = [0, 0]); r[0] += g.sides; r[1] += g.wins; }
      }
      perDay.set(d, pd);
    }
    return { T, F, byRank, perDay, from, to, days, base: T.sides ? T.wins / T.sides : null };
  }

  // ── items ───────────────────────────────────────────────────────────────────
  const KINDS = {
    move: { one: 'Move', many: 'moves', emoji: '🎴', win: a => [v(a, 'w'), v(a, 'n')], share: (a, T) => ratio(v(a, 'n'), T.sides),
      shareName: 'Pick', shareLong: 'Pick rate', shareHelp: 'share of decks that had it',
      winHelp: 'win % of the sides that had it in a deck', used: 'Used it', held: 'Had it, never used' },
    card: { one: 'Card', many: 'cards', emoji: '🃏', win: a => [v(a, 'uw'), v(a, 'u')], share: a => ratio(v(a, 'uses'), v(a, 'drawn')),
      shareName: 'Play', shareLong: 'Play rate', shareHelp: 'plays per time drawn',
      winHelp: 'win % of the sides that played it', used: 'Played it', held: 'Drew it, never played' },
    stance: { one: 'Stance', many: 'stances', emoji: '🔸', win: a => [v(a, 'w'), v(a, 'n')], share: (a, T) => ratio(v(a, 'n'), T.sides),
      shareName: 'Used', shareLong: 'Use rate', shareHelp: 'share of sides that were in it',
      winHelp: 'win % of the sides that were in it', used: 'Shifted into it', held: 'Only started in it' },
  };
  const metaOf = key => (META.items[key] || { name: key.slice(key.indexOf(':') + 1), emoji: '' });
  const nameOf = key => { const m = metaOf(key); return `${m.emoji ? `${m.emoji} ` : ''}${m.name}`; };

  function itemRows(kind, T, base) {
    const keys = new Set(Object.keys(META.items).filter(k => k.startsWith(`${kind}:`)));
    Object.keys(T.items).filter(k => k.startsWith(`${kind}:`)).forEach(k => keys.add(k)); // a removed one still shows
    return [...keys].map(key => {
      const a = T.items[key] || [], [W, N] = KINDS[kind].win(a), ci = wilson(W, N);
      const verdict = verdictOf(ci, N, base);
      return { key, kind, a, W, N, ci, p: N ? W / N : null, delta: N >= META.minSample && base != null ? W / N - base : null, share: KINDS[kind].share(a, T), verdict };
    });
  }

  // ── tooltip ─────────────────────────────────────────────────────────────────
  const tip = $('#tip');
  function placeTip(x, y) {
    const r = tip.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 14;
    if (top + r.height > innerHeight - 8) top = y - r.height - 14;
    tip.style.left = `${Math.max(8, left)}px`; tip.style.top = `${Math.max(8, top)}px`;
  }
  /** rows: [value, label, colour var or null] — the value leads. */
  function showTip(title, rows, x, y) {
    tip.replaceChildren(title ? h('div', { class: 't-title' }, title) : '',
      ...rows.map(([val, label, color]) => h('div', { class: 't-row' }, color ? h('i', { class: 'key', style: `background:var(${color})` }) : null, h('b', null, val), label ? h('span', null, label) : null)));
    tip.hidden = false;
    placeTip(x, y);
  }
  const hideTip = () => { tip.hidden = true; };
  function hoverTip(el, fn) {
    el.addEventListener('pointerenter', e => { const [t, rows] = fn(); showTip(t, rows, e.clientX, e.clientY); });
    el.addEventListener('pointermove', e => placeTip(e.clientX, e.clientY));
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('focus', () => { const b = el.getBoundingClientRect(), [t, rows] = fn(); showTip(t, rows, b.left + b.width / 2, b.bottom); });
    el.addEventListener('blur', hideTip);
  }
  const winTipRows = (W, N, ref, refName) => {
    const ci = wilson(W, N);
    return [[pct(W / N, 1), 'win'], [`${pct(ci.lo)}–${pct(ci.hi)}`, '95% range'], [int(N), 'sides'], ...(ref != null ? [[pts(W / N - ref), `vs ${refName || 'average'} ${pct(ref, 1)}`]] : [])];
  };

  // ── building blocks ─────────────────────────────────────────────────────────
  function card(title, sub, chart, table, { wide = false, cls = '' } = {}) {
    const c = h('section', { class: `card${wide ? ' wide' : ''}${cls ? ` ${cls}` : ''}` });
    let btn = null;
    if (table) {
      btn = h('button', { class: 'ghost', type: 'button', 'aria-pressed': 'false', onclick: () => {
        const on = c.classList.toggle('show-table'); btn.setAttribute('aria-pressed', String(on)); btn.textContent = on ? 'Chart' : 'Table';
      } }, 'Table');
    }
    c.append(h('div', { class: 'card-head' }, h('div', null, h('h2', null, title), sub ? h('p', { class: 'note' }, sub) : null), btn), h('div', { class: 'chart-view' }, chart));
    if (table) c.append(h('div', { class: 'table-view tbl-wrap' }, table));
    return c;
  }
  function simpleTable(head, rows) {
    return h('table', null, h('thead', null, h('tr', null, head.map(x => h('th', null, x)))), h('tbody', null, rows.map(r => h('tr', null, r.map(x => h('td', null, x))))));
  }
  const kpi = (label, value, note) => h('div', { class: 'kpi' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), note ? h('div', { class: 'delta' }, note) : null);
  const note = text => h('p', { class: 'note' }, text);
  const emptyCard = text => h('div', { class: 'card wide empty' }, text);

  /** A win-% domain that holds every 95% range and the reference, snapped to 10%. */
  function domainOf(list, ref) {
    let lo = 1, hi = 0;
    list.forEach(r => { if (r.ci) { lo = Math.min(lo, r.ci.lo); hi = Math.max(hi, r.ci.hi); } });
    if (ref != null) { lo = Math.min(lo, ref); hi = Math.max(hi, ref); }
    if (lo > hi) { lo = 0; hi = 1; }
    lo = Math.max(0, Math.floor(lo * 10 + 1e-9) / 10); hi = Math.min(1, Math.ceil(hi * 10 - 1e-9) / 10);
    if (hi - lo < 0.2) { const mid = (lo + hi) / 2; lo = Math.max(0, Math.min(0.8, Math.round((mid - 0.1) * 10) / 10)); hi = lo + 0.2; }
    return [lo, hi];
  }
  const ticksOf = ([lo, hi]) => { const step = hi - lo > 0.45 ? 0.2 : 0.1, out = []; for (let t = lo; t <= hi + 1e-9; t += step) out.push(Math.round(t * 100) / 100); return out; };

  /** One row's track: the 95% range, the dot, and the dashed reference. */
  function track(ci, verdict, dom, ref) {
    const x = p => `${((p - dom[0]) / (dom[1] - dom[0])) * 100}%`;
    const t = h('span', { class: 'track' });
    if (ref != null) t.append(h('i', { class: 'ref', style: `left:${x(ref)}` }));
    if (ci) {
      const cls = verdict === 'strong' || verdict === 'weak' ? ` ${verdict}` : '';
      t.append(h('i', { class: `whisker${cls}`, style: `left:${x(ci.lo)};width:calc(${x(ci.hi)} - ${x(ci.lo)})` }),
        h('i', { class: `dot${verdict === 'few' ? ' few' : cls}`, style: `left:${x(ci.p)}` }));
    }
    return t;
  }

  /** Win % per row with its 95% range against a dashed reference (rows: { key, label, W, N, onPick }). */
  function dotPlot(rows, ref, refName) {
    const list = rows.filter(r => r.N > 0).map(r => ({ ...r, ci: wilson(r.W, r.N) }));
    const dom = domainOf(list, ref);
    const wrap = h('div', { class: 'dots' });
    const axis = h('span', { class: 'track' }, ticksOf(dom).map(t => h('span', { style: `left:${((t - dom[0]) / (dom[1] - dom[0])) * 100}%` }, pct(t))));
    wrap.append(h('div', { class: 'dot-axis', 'aria-hidden': 'true' }, h('span'), axis, h('span')));
    for (const r of list) {
      const verdict = verdictOf(r.ci, r.N, ref);
      const row = h('div', { class: `dot-row${r.onPick ? ' pick' : ''}`, tabindex: '0', role: r.onPick ? 'button' : null },
        h('span', { class: 'dot-label' }, r.label), track(r.ci, verdict, dom, ref), h('span', { class: 'dot-val' }, pct(r.ci.p), ' ', h('small', null, verdict === 'few' ? '○' : '')));
      hoverTip(row, () => [r.label, [...winTipRows(r.W, r.N, ref, refName), [VERDICT[verdict], '']]]);
      if (r.onPick) { row.addEventListener('click', r.onPick); row.addEventListener('keydown', e => { if (e.key === 'Enter') r.onPick(); }); }
      wrap.append(row);
    }
    if (!list.length) wrap.append(note('No fights for this yet.'));
    return wrap;
  }
  const dotTable = (rows, ref) => simpleTable(['', 'Win', '95% range', 'Sides', ref != null ? '± avg' : ''],
    rows.filter(r => r.N > 0).map(r => { const ci = wilson(r.W, r.N); return [r.label, pct(ci.p, 1), `${pct(ci.lo)}–${pct(ci.hi)}`, int(r.N), ref != null ? pts(ci.p - ref) : '']; }));

  function niceMax(m) {
    if (m <= 0) return 1;
    const step = 10 ** Math.floor(Math.log10(m / 4)), n = m / 4 / step;
    const k = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * step;
    return { max: Math.ceil(m / k) * k, step: k };
  }

  /** Stacked columns: buckets [{ label, values }] · series [{ key, name, color }]. */
  function columns(buckets, series) {
    const tot = b => series.reduce((a, sr) => a + (b.values[sr.key] || 0), 0);
    const { max, step } = niceMax(Math.max(1, ...buckets.map(tot)));
    const box = h('div', { class: 'cols' });
    for (let t = 0; t <= max + 1e-9; t += step) box.append(h('div', { class: `gl${t ? '' : ' base'}`, style: `bottom:${(t / max) * 100}%` }, h('span', null, int(t))));
    const bars = h('div', { class: 'bars' });
    buckets.forEach(b => {
      const col = h('div', { class: 'col', tabindex: '0' });
      const segs = series.filter(sr => b.values[sr.key] > 0);
      segs.forEach((sr, i) => col.append(h('div', { class: `seg${i === segs.length - 1 ? ' top' : ''}`, style: `height:${(b.values[sr.key] / max) * 100}%;background:var(${sr.color})` })));
      hoverTip(col, () => [b.label, [...series.map(sr => [int(b.values[sr.key] || 0), sr.name, sr.color]), [int(tot(b)), 'in all']]]);
      bars.append(col);
    });
    box.append(bars);
    const every = Math.max(1, Math.ceil(buckets.length / 7));
    const xl = h('div', { class: 'cols-x', 'aria-hidden': 'true' }, buckets.map((b, i) => (i % every ? null : h('span', { style: `left:${((i + 0.5) / buckets.length) * 100}%` }, b.short || b.label))));
    const legend = h('div', { class: 'legend' }, series.map(sr => h('span', null, h('i', { class: 'sw', style: `background:var(${sr.color})` }), sr.name)));
    return h('div', null, legend, box, xl);
  }

  /** Ranked bars of shares (a count each). */
  function shareBars(rows) {
    const total = rows.reduce((a, r) => a + r.n, 0), max = Math.max(1, ...rows.map(r => r.n));
    return h('div', null, rows.map(r => {
      const row = h('div', { class: 'hbar', tabindex: '0' }, h('span', { class: 'dot-label' }, r.label), h('span', null, h('div', { class: 'bar', style: `width:${(r.n / max) * 100}%` })), h('span', { class: 'val' }, pct(r.n / total)));
      hoverTip(row, () => [r.label, [[int(r.n), 'fights'], [pct(r.n / total, 1), 'of them']]]);
      return row;
    }));
  }

  let drawQueue = [];
  /** A line over buckets (SVG, drawn at the box's real width): points [{ label, p, lo?, hi?, n }]. */
  function lineChart(points, { ref = null, refName = 'average', domain = null, fmtY = x => pct(x), tipRows } = {}) {
    const box = h('div', { class: 'line' });
    drawQueue.push(() => {
      const W = Math.max(260, box.clientWidth), H = 190, m = { l: 40, r: ref != null ? 68 : 14, t: 12, b: 24 };
      const pw = W - m.l - m.r, ph = H - m.t - m.b;
      const dom = domain || domainOf(points.filter(p => p.p != null).map(p => ({ ci: { lo: p.lo != null ? p.lo : p.p, hi: p.hi != null ? p.hi : p.p } })), ref);
      const X = i => m.l + (points.length > 1 ? (i / (points.length - 1)) * pw : pw / 2), Y = val => m.t + (1 - (val - dom[0]) / (dom[1] - dom[0])) * ph;
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img' });
      const ticks = domain ? [0, domain[1] / 2, domain[1]] : ticksOf(dom);
      ticks.forEach((t, i) => { svg.append(s('line', { class: i ? 'gridline' : 'baseline', x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) })); const tx = s('text', { x: m.l - 6, y: Y(t) + 4, 'text-anchor': 'end' }); tx.textContent = fmtY(t); svg.append(tx); });
      const every = Math.max(1, Math.ceil(points.length / 6));
      points.forEach((p, i) => { if (i % every) return; const tx = s('text', { x: X(i), y: H - 6, 'text-anchor': 'middle' }); tx.textContent = p.short || p.label; svg.append(tx); });
      const have = points.map((p, i) => ({ ...p, i })).filter(p => p.p != null);
      const withCi = have.filter(p => p.lo != null);
      if (withCi.length > 1) svg.append(s('path', { class: 'band', d: `M${withCi.map(p => `${X(p.i)},${Y(p.hi)}`).join('L')}L${withCi.slice().reverse().map(p => `${X(p.i)},${Y(p.lo)}`).join('L')}Z` }));
      if (ref != null) {
        svg.append(s('line', { class: 'refline', x1: m.l, x2: W - m.r, y1: Y(ref), y2: Y(ref) }));
        const tx = s('text', { x: W - m.r + 6, y: Y(ref) + 4 }); tx.textContent = `${refName} ${pct(ref, 1)}`; svg.append(tx); // past the plot's end: never on the data
      }
      if (have.length > 1) svg.append(s('path', { class: 'series', d: `M${have.map(p => `${X(p.i)},${Y(p.p)}`).join('L')}` }));
      have.forEach(p => svg.append(s('circle', { class: 'pt', cx: X(p.i), cy: Y(p.p), r: 4 })));
      const cross = s('line', { class: 'cross', y1: m.t, y2: m.t + ph, visibility: 'hidden' });
      svg.append(cross);
      const hit = s('rect', { x: m.l - 10, y: 0, width: pw + 20, height: H, fill: 'transparent', tabindex: '0' });
      let at = points.length - 1;
      const show = (i, x, y) => {
        at = Math.max(0, Math.min(points.length - 1, i));
        const p = points[at];
        cross.setAttribute('x1', X(at)); cross.setAttribute('x2', X(at)); cross.setAttribute('visibility', 'visible');
        showTip(p.label, tipRows(p), x, y);
      };
      hit.addEventListener('pointermove', e => { const b = svg.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width) * W; show(Math.round(((x - m.l) / pw) * (points.length - 1)), e.clientX, e.clientY); });
      hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
      hit.addEventListener('focus', () => { const b = svg.getBoundingClientRect(); show(at, b.left + (X(at) / W) * b.width, b.top + 20); });
      hit.addEventListener('blur', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
      hit.addEventListener('keydown', e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); const b = svg.getBoundingClientRect(), i = at + (e.key === 'ArrowLeft' ? -1 : 1); show(i, b.left + (X(Math.max(0, Math.min(points.length - 1, i))) / W) * b.width, b.top + 20); } });
      svg.append(hit);
      box.replaceChildren(svg);
    });
    return box;
  }

  /** Share (x) against win % (y), one dot per item with enough sides. */
  function scatter(rows, base, xName, onPick) {
    const list = rows.filter(r => r.delta != null && r.share != null);
    if (list.length < 2) return note(`Not enough yet: an item needs ${META.minSample} sides before it shows here.`);
    const xMax = niceMax(Math.max(...list.map(r => r.share))).max;
    const dom = domainOf(list.map(r => ({ ci: { lo: r.p, hi: r.p } })), base);
    const X = x => (x / xMax) * 100, Y = y => ((y - dom[0]) / (dom[1] - dom[0])) * 100;
    const box = h('div', { class: 'scatter', role: 'img', 'aria-label': `${xName} against win %` });
    const xs = niceMax(xMax);
    for (let t = 0; t <= xMax + 1e-9; t += xs.step) box.append(h('i', { class: 'gx', style: `left:${X(t)}%` }), h('span', { class: 'tx', style: `left:${X(t)}%` }, pct(t)));
    ticksOf(dom).forEach(t => box.append(h('i', { class: 'gy', style: `bottom:${Y(t)}%` }), h('span', { class: 'ty', style: `bottom:${Y(t)}%;transform:translateY(50%)` }, pct(t))));
    if (base != null) box.append(h('i', { class: 'href', style: `bottom:${Y(base)}%` }, h('span', null, `average ${pct(base, 1)}`)));
    const byDelta = list.slice().sort((a, b) => b.delta - a.delta), named = new Set([...byDelta.slice(0, 3), ...byDelta.slice(-3)].map(r => r.key));
    for (const r of list) {
      const dot = h('span', { class: `hit${r.key === state.item ? ' sel' : ''}`, tabindex: '0', role: 'button', 'aria-label': nameOf(r.key), style: `left:${X(r.share)}%;bottom:calc(${Y(r.p)}% - 12px)` });
      hoverTip(dot, () => [nameOf(r.key), [[pct(r.p, 1), 'win'], [pct(r.share, 1), xName.toLowerCase()], [int(r.N), 'sides'], [pts(r.delta), `vs average ${pct(base, 1)}`]]]);
      dot.addEventListener('click', () => onPick(r.key));
      dot.addEventListener('keydown', e => { if (e.key === 'Enter') onPick(r.key); });
      box.append(dot);
      if (named.has(r.key) || r.key === state.item) {
        const left = X(r.share) > 75;
        box.append(h('span', { class: 'lbl', 'data-rank': r.key === state.item ? 9 : Math.abs(r.delta) * 100, style: `left:${X(r.share)}%;bottom:${Y(r.p)}%;transform:translate(${left ? 'calc(-100% - 10px)' : '10px'},50%)` }, nameOf(r.key)));
      }
    }
    drawQueue.push(() => { // a name that would sit on another one gives way (the selected one, then the extremes, keep theirs)
      const placed = [];
      [...box.querySelectorAll('.lbl')].sort((a, b) => b.dataset.rank - a.dataset.rank).forEach(el => {
        const r = el.getBoundingClientRect();
        if (placed.some(q => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top)) el.hidden = true; else placed.push(r);
      });
    });
    return h('div', null, box, h('div', { class: 'axis-name' }, `${xName} →`));
  }

  // ── views ───────────────────────────────────────────────────────────────────
  const whoName = () => (state.who === 'p' ? 'Players' : 'NPC sides');

  function overview(agg) {
    const { T, F, perDay, from, to, base } = agg;
    if (!F.n) return [emptyCard('No fights match these filters.')];
    const daysWith = [...perDay.values()].filter(d => d.players);
    const out = [];
    out.push(h('div', { class: 'kpis' },
      kpi('Fights', int(F.n), `${F.staked ? `${int(F.staked)} with a bid · ` : ''}${fmtDay(from)} – ${fmtDay(to)}`),
      kpi('Players a day', daysWith.length ? int(daysWith.reduce((a, d) => a + d.players, 0) / daysWith.length) : '·', 'average, any mode'),
      kpi(`${whoName()} win`, pct(base, 1), `${int(T.sides)} sides`),
      kpi('Rounds a fight', fix(ratio(F.rounds, F.n)), 'turns of the longer side'),
      kpi('Going first wins', pct(ratio(F.firstWon, F.decided), 1), `${int(F.decided)} fights with a winner`)));

    // fights per day (or week, past 62 days)
    const cal = calendar(from, to), weekly = cal.length > 62, buckets = new Map();
    cal.forEach(d => {
      const k = weekly ? weekOf(d) : d, pd = perDay.get(d) || { pvp: 0, npc: 0 };
      const b = buckets.get(k) || { label: weekly ? `Week of ${fmtDay(k)}` : fmtDay(k), short: fmtDay(k), values: { pvp: 0, npc: 0 } };
      b.values.pvp += pd.pvp || 0; b.values.npc += pd.npc || 0; buckets.set(k, b);
    });
    const bl = [...buckets.values()], series = [{ key: 'pvp', name: '⚔️ PvP', color: '--series-1' }, { key: 'npc', name: '🤖 vs NPC', color: '--series-2' }];
    const grid = h('div', { class: 'grid' });
    grid.append(card(weekly ? 'Fights per week' : 'Fights per day', 'Every fight that ended, by mode', columns(bl, series),
      simpleTable([weekly ? 'Week' : 'Day', 'PvP', 'vs NPC', 'All'], bl.map(b => [b.label, int(b.values.pvp), int(b.values.npc), int(b.values.pvp + b.values.npc)])), { wide: true }));

    // the watch list: what wins clearly more or less than average
    const all = ['move', 'card', 'stance'].flatMap(k => itemRows(k, T, base)).filter(r => r.verdict === 'strong' || r.verdict === 'weak').sort((a, b) => b.delta - a.delta);
    const watch = all.map(r => ({ key: r.key, label: `${KINDS[r.kind].emoji} ${nameOf(r.key)}`, W: r.W, N: r.N, onPick: () => go({ tab: r.kind, item: r.key }) }));
    grid.append(card('🔎 Watch list', `Moves, cards and stances whose win % is clearly above or below ${whoName().toLowerCase()}’ ${pct(base, 1)} (the dashed line). Click one to open it.`,
      watch.length ? dotPlot(watch, base) : note('Nothing stands out yet: no move, card or stance wins clearly more or less than average. That needs more fights.'),
      watch.length ? dotTable(watch, base) : null, { wide: true }));

    const tiers = Object.entries(T.tiers).map(([id, [n, w]]) => ({ id, n, w, t: META.tiers[id] || { name: id, emoji: '', level: 99 } }))
      .sort((a, b) => (a.t.level || 0) - (b.t.level || 0) || (a.t.rating || 0) - (b.t.rating || 0));
    if (tiers.length) {
      const rows = tiers.map(x => ({ label: `${x.t.emoji} ${x.t.name}`, W: x.w, N: x.n }));
      grid.append(card(state.who === 'p' ? '🤖 Players vs each NPC level' : '🤖 NPC wins by level', 'Win % with its 95% range; the dashed line is 50%', dotPlot(rows, 0.5, 'even'), dotTable(rows, 0.5)));
    }
    if (state.who === 'p' && state.rank === 'all') {
      const ranks = META.ranks.slice().reverse().filter(r => agg.byRank[r.id]).map(r => ({ label: `${r.emoji} ${r.name}`, W: agg.byRank[r.id][1], N: agg.byRank[r.id][0] }));
      if (ranks.length) grid.append(card('🏅 Win % by rank', 'Rank at the start of the fight; the dashed line is all players', dotPlot(ranks, base), dotTable(ranks, base)));
    }
    const ends = Object.entries(F.ends).map(([id, n]) => ({ label: META.ends[id] || id, n })).sort((a, b) => b.n - a.n);
    grid.append(card('🏁 How fights end', 'Share of fights', shareBars(ends), simpleTable(['End', 'Fights', 'Share'], ends.map(e => [e.label, int(e.n), pct(e.n / F.n, 1)]))));
    const traits = Object.entries(T.traits).map(([id, [n, w]]) => ({ label: `${(META.traits[id] || {}).emoji || ''} ${(META.traits[id] || {}).name || id}`, W: w, N: n }));
    if (traits.length) grid.append(card('🧬 Traits', 'Sides with a Glorp of that trait; the dashed line is the average', dotPlot(traits, base), dotTable(traits, base)));
    const pers = Object.entries(T.personas).map(([id, [n, w]]) => ({ label: `${(META.personas[id] || {}).emoji || ''} ${(META.personas[id] || {}).name || id}`, W: w, N: n }));
    if (pers.length) grid.append(card('🎭 NPC personalities', 'NPC sides with a Glorp of that personality', dotPlot(pers, base), dotTable(pers, base)));
    out.push(grid);
    return out;
  }

  const COLS = {
    move: [
      { id: 'n', label: 'Decks', title: 'Sides that had it in a deck', get: r => v(r.a, 'n'), fmt: int },
      { id: 'share', label: 'Pick', title: 'Share of decks that had it', get: r => r.share, fmt: x => pct(x) },
      { id: 'win', label: 'Win', get: r => (r.N >= META.minSample ? r.p : null), fmt: x => pct(x, 1) },
      { id: 'delta', label: '±', title: 'Points above or below the average', get: r => r.delta, fmt: pts },
      { id: 'plot' }, { id: 'verdict' },
      { id: 'used', label: 'Used', title: 'Of the decks that had it, how many used it', get: r => ratio(v(r.a, 'u'), v(r.a, 'n')), fmt: x => pct(x) },
      { id: 'per', label: 'Uses/fight', get: r => ratio(v(r.a, 'uses'), v(r.a, 'n')), fmt: x => fix(x) },
      { id: 'dmg', label: 'Dmg/use', get: r => ratio(v(r.a, 'dmg'), v(r.a, 'uses')), fmt: x => fix(x) },
    ],
    card: [
      { id: 'n', label: 'Drawn', title: 'Sides that drew it', get: r => v(r.a, 'n'), fmt: int },
      { id: 'played', label: 'Played', title: 'Sides that played it', get: r => v(r.a, 'u'), fmt: int },
      { id: 'share', label: 'Play', title: 'Plays per time drawn', get: r => r.share, fmt: x => pct(x) },
      { id: 'win', label: 'Win', title: 'Win % of the sides that played it', get: r => (r.N >= META.minSample ? r.p : null), fmt: x => pct(x, 1) },
      { id: 'delta', label: '±', get: r => r.delta, fmt: pts },
      { id: 'plot' }, { id: 'verdict' },
      { id: 'dmg', label: 'Dmg/play', get: r => ratio(v(r.a, 'dmg'), v(r.a, 'uses')), fmt: x => fix(x) },
    ],
    stance: [
      { id: 'n', label: 'Sides', title: 'Sides that were in it', get: r => v(r.a, 'n'), fmt: int },
      { id: 'share', label: 'Used', title: 'Share of sides that were in it', get: r => r.share, fmt: x => pct(x) },
      { id: 'win', label: 'Win', get: r => (r.N >= META.minSample ? r.p : null), fmt: x => pct(x, 1) },
      { id: 'delta', label: '±', get: r => r.delta, fmt: pts },
      { id: 'plot' }, { id: 'verdict' },
      { id: 'shifts', label: 'Shifts/fight', get: r => ratio(v(r.a, 'shifts'), v(r.a, 'n')), fmt: x => fix(x) },
      { id: 'turns', label: 'Turns/fight', title: 'Turns started in it', get: r => ratio(v(r.a, 'turns'), v(r.a, 'n')), fmt: x => fix(x) },
    ],
  };

  function itemTable(kind, rows, base) {
    const cols = COLS[kind], sortCol = cols.find(c => c.id === state.sort && c.get) || cols.find(c => c.id === 'delta'), dir = Number(state.dir) || -1;
    const sorted = rows.slice().sort((a, b) => {
      const x = sortCol.get(a), y = sortCol.get(b);
      if (x == null && y == null) return b.N - a.N;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x - y) * dir || b.N - a.N;
    });
    const dom = domainOf(rows.filter(r => r.N >= META.minSample), base);
    const head = h('tr', null, h('th', null, KINDS[kind].one), cols.map(c => {
      if (!c.get) return h('th', { class: c.id === 'plot' ? 'plot' : '' }, c.id === 'plot' ? `${pct(dom[0])} – ${pct(dom[1])}` : '');
      const on = c === sortCol;
      return h('th', { class: 'sortable', title: c.title || null, 'aria-sort': on ? (dir < 0 ? 'descending' : 'ascending') : null,
        onclick: () => go({ sort: c.id, dir: on ? String(-dir) : '-1' }) }, c.label, on ? (dir < 0 ? ' ↓' : ' ↑') : '');
    }));
    const body = h('tbody', null, sorted.map(r => {
      const tr = h('tr', { class: `pick${r.key === state.item ? ' sel' : ''}`, tabindex: '0', onclick: () => go({ item: r.key === state.item ? '' : r.key }),
        onkeydown: e => { if (e.key === 'Enter') go({ item: r.key === state.item ? '' : r.key }); } },
      h('td', null, nameOf(r.key)), cols.map(c => {
        if (c.id === 'plot') { const td = h('td', { class: 'plot' }, track(r.N >= META.minSample ? r.ci : null, r.verdict, dom, base)); if (r.N) hoverTip(td, () => [nameOf(r.key), winTipRows(r.W, r.N, base)]); return td; }
        if (c.id === 'verdict') return h('td', { class: 'verdict muted', title: VERDICT_HELP[r.verdict].replace('{min}', META.minSample) }, VERDICT[r.verdict]);
        const val = c.get(r);
        return h('td', { class: val == null ? 'muted' : '' }, val == null ? '·' : c.fmt(val));
      }));
      return tr;
    }));
    return h('div', { class: 'tbl-wrap' }, h('table', null, h('thead', null, head), body));
  }

  function itemsView(kind, agg) {
    const { T, base } = agg, K = KINDS[kind];
    if (!T.sides) return [emptyCard('No fights match these filters.')];
    const rows = itemRows(kind, T, base), out = [];
    const pick = key => go({ item: key === state.item ? '' : key });
    const sel = state.item && state.item.startsWith(`${kind}:`) && rows.find(r => r.key === state.item);
    if (sel) out.push(detailView(sel, agg));
    const grid = h('div', { class: 'grid' });
    grid.append(card(`${K.emoji} ${K.one}s`, `${whoName()} win ${pct(base, 1)} over ${int(T.sides)} sides (the dashed line). Win is the ${K.winHelp}; the bar is its 95% range, shown from ${META.minSample} sides. Click a column to sort, a row to open it.`,
      itemTable(kind, rows, base), null, { wide: true }));
    grid.append(card(`${K.shareLong} against win %`, `Each dot is one ${K.one.toLowerCase()} with ${META.minSample}+ sides. Top-left: rarely taken but winning. Bottom-right: popular but losing.`,
      scatter(rows, base, K.shareLong, pick), null, { wide: true }));
    if (kind === 'stance') grid.append(popsCard(T));
    out.push(grid);
    return out;
  }

  function popsCard(T) {
    const pops = Object.keys(META.items).filter(k => k.startsWith('pop:')).map(key => ({ key, a: T.items[key] || [] })).filter(p => v(p.a, 'uses'));
    if (!pops.length) return card('🎆 Tower pops', null, note('No towers popped yet.'));
    return card('🎆 Tower pops', 'What popping each tower did, on average', simpleTable(['Tower', 'Pops', 'Dmg', 'Heal', '✨ made', 'Win % when popped'],
      pops.map(p => [nameOf(p.key), int(v(p.a, 'uses')), fix(ratio(v(p.a, 'dmg'), v(p.a, 'uses'))), fix(ratio(v(p.a, 'heal'), v(p.a, 'uses'))), fix(ratio(v(p.a, 'gain'), v(p.a, 'uses'))),
        v(p.a, 'n') >= META.minSample ? pct(v(p.a, 'w') / v(p.a, 'n'), 1) : `· (${v(p.a, 'n')})`])), null, { wide: true });
  }

  /** One move / card / stance in full. */
  function detailView(r, agg) {
    const K = KINDS[r.kind], m = metaOf(r.key), a = r.a, base = agg.base;
    const tags = [K.one, m.cost != null ? `${m.cost}✨` : null, m.rarity ? `rarity ${m.rarity}` : null, m.pool && m.pool !== 'all' ? m.pool : null, m.role || null, m.tag || null].filter(Boolean).join(' · ');
    const c = h('section', { class: 'card wide detail', id: 'detail' });
    c.append(h('div', { class: 'card-head' }, h('div', null, h('h2', null, nameOf(r.key)), h('p', { class: 'note' }, tags)),
      h('button', { class: 'ghost', type: 'button', onclick: () => go({ item: '' }) }, '✕ Close')));
    if (m.text) c.append(h('p', { class: 'text' }, m.text));
    c.append(h('div', { class: 'kpis' },
      kpi('Win', r.N ? pct(r.p, 1) : '·', r.delta != null ? `${pts(r.delta)} vs ${pct(base, 1)} · 95%: ${pct(r.ci.lo)}–${pct(r.ci.hi)}` : `${int(r.N)} sides: too few to tell`),
      kpi(K.shareLong, pct(r.share, 1), K.shareHelp),
      kpi('Sides', int(r.N), K.winHelp.replace('win % of ', '')),
      kpi('Verdict', VERDICT[r.verdict], VERDICT_HELP[r.verdict].replace('{min}', META.minSample))));

    const uses = v(a, 'uses'), n = v(a, 'n'), facts = [];
    const fact = (label, val) => { if (val != null && val !== '·' && val !== '0' && val !== '0.0' && val !== '0%') facts.push(h('div', null, h('span', null, label), h('b', null, val))); };
    if (r.kind === 'card') { fact('Times drawn', int(v(a, 'drawn'))); fact('Times played', int(uses)); fact('Sides that drew it', int(n)); fact('Sides that played it', int(v(a, 'u'))); }
    if (r.kind === 'move') { fact('Sides with it', int(n)); fact('Glorps with it', int(v(a, 'deck'))); fact('Used in', pct(ratio(v(a, 'u'), n))); fact('Uses a fight', fix(ratio(uses, n))); }
    if (r.kind === 'stance') { fact('Sides in it', int(n)); fact('Shifts into it a fight', fix(ratio(v(a, 'shifts'), n))); fact('Turns started in it a fight', fix(ratio(v(a, 'turns'), n))); }
    fact('♦️ Combo', pct(ratio(v(a, 'combos'), uses)));
    fact('🔁 Encore replays', v(a, 'encores') ? int(v(a, 'encores')) : null);
    fact('🔒 Fizzled', pct(ratio(v(a, 'fizzles'), uses)));
    const each = r.kind === 'card' ? 'a play' : 'a use';
    fact(`💥 Damage ${each}`, fix(ratio(v(a, 'dmg'), uses))); fact(`💚 Healing ${each}`, fix(ratio(v(a, 'heal'), uses)));
    fact(`✨ Made ${each}`, fix(ratio(v(a, 'gain'), uses))); fact(`🫗 Drained ${each}`, fix(ratio(v(a, 'drain'), uses)));
    fact(`🩸 To itself ${each}`, fix(ratio(v(a, 'self'), uses))); fact(`💸 ✨ paid ${each}`, fix(ratio(v(a, 'wh'), uses)));
    fact('⏳ Lobs landed', v(a, 'lobs') ? int(v(a, 'lobs')) : null); fact('⏳ Lobs that hit', pct(ratio(v(a, 'lobHits'), v(a, 'lobs'))));
    if (facts.length) c.append(h('div', { class: 'facts' }, facts));

    const grid = h('div', { class: 'grid', style: 'margin-top:12px' });
    const tr = trendOf(r, agg);
    grid.append(card(`Win % ${tr.daily ? 'by day' : 'by week'}`, 'The band is the 95% range; the dashed line is the average for the whole period',
      lineChart(tr.points, { ref: base, refName: 'avg', tipRows: p => (p.n ? [[pct(p.p, 1), 'win'], [`${pct(p.lo)}–${pct(p.hi)}`, '95% range'], [int(p.n), 'sides']] : [['·', 'no sides']]) }),
      simpleTable(['', 'Win', '95% range', 'Sides'], tr.points.map(p => [p.label, pct(p.p, 1), p.n ? `${pct(p.lo)}–${pct(p.hi)}` : '·', int(p.n)]))));
    const sMax = niceMax(Math.max(0.01, ...tr.points.map(p => p.share || 0))).max;
    grid.append(card(`${K.shareLong} ${tr.daily ? 'by day' : 'by week'}`, K.shareHelp,
      lineChart(tr.points.map(p => ({ ...p, p: p.share, lo: null, hi: null })), { domain: [0, sMax], tipRows: p => [[pct(p.p, 1), K.shareLong.toLowerCase()]] }),
      simpleTable(['', K.shareLong], tr.points.map(p => [p.label, pct(p.share, 1)]))));
    const uh = [{ label: K.used, W: v(a, 'uw'), N: v(a, 'u') }, { label: K.held, W: v(a, 'w') - v(a, 'uw'), N: n - v(a, 'u') }];
    grid.append(card(r.kind === 'card' ? 'Played or not' : r.kind === 'stance' ? 'Shifted in or not' : 'Used or not', 'Does using it go with winning? The dashed line is the average', dotPlot(uh, base), dotTable(uh, base)));
    if (state.who === 'p') {
      const ranks = rankRows(r, agg);
      if (ranks.length) grid.append(card('By rank', 'Rank at the start of the fight; the dashed line is the average', dotPlot(ranks, base), dotTable(ranks, base)));
    }
    c.append(grid);
    return c;
  }

  function trendOf(r, agg) {
    const K = KINDS[r.kind], cal = calendar(agg.from, agg.to), daily = cal.length <= 21, buckets = new Map();
    for (const d of cal) {
      const k = daily ? d : weekOf(d);
      if (!buckets.has(k)) buckets.set(k, { k, a: [], sides: 0, wins: 0 });
      const file = cache.get(d), b = buckets.get(k);
      if (!file) continue;
      for (const g of file.groups) if (matchGroup(g)) { b.sides += g.sides; b.wins += g.wins; if (g.items[r.key]) addArr(b.a, g.items[r.key]); }
    }
    const points = [...buckets.values()].map(b => {
      const [W, N] = K.win(b.a), ci = wilson(W, N);
      return { label: daily ? fmtDay(b.k) : `Week of ${fmtDay(b.k)}`, short: fmtDay(b.k), p: N ? W / N : null, lo: ci && ci.lo, hi: ci && ci.hi, n: N, share: K.share(b.a, b) };
    });
    return { daily, points };
  }

  function rankRows(r, agg) {
    const K = KINDS[r.kind], per = {};
    for (const d of agg.days) for (const g of cache.get(d).groups) if (g.who === 'p' && matchGroup(g, true) && g.items[r.key]) addArr(per[g.rank] || (per[g.rank] = []), g.items[r.key]);
    return META.ranks.slice().reverse().filter(x => per[x.id]).map(x => { const [W, N] = K.win(per[x.id]); return { label: `${x.emoji} ${x.name}`, W, N }; });
  }

  function helpView() {
    const dl = (...pairs) => h('dl', null, pairs.map(([t, d]) => [h('dt', null, t), h('dd', null, d)]));
    return h('section', { class: 'card help' },
      h('h2', null, 'What this is'),
      h('p', null, 'Every finished fight on the server (not Miki’s lessons) is counted by the bot. Once a day it sends the day’s totals here. Only totals: no names, Discord ids or decks.'),
      h('h2', null, 'The filters'),
      dl(['Period', 'The last 7, 30 or 90 days, all time, or one balance patch. A patch is the label the bot puts on every fight (DATA.patch in cfg/combatValues.js): change it when a balance patch ships, and the patch filter shows before and after.'],
        ['Mode / Team', 'PvP or vs NPC fights, and 1v1, 2v2 or 3v3.'],
        ['Sides', 'Players: the people’s sides. NPCs: the bots’ sides (how their decks do).'],
        ['Rank', 'The player’s rank when the fight started (from their RP).']),
      h('h2', null, 'Reading win %'),
      dl(['Average (dashed line)', 'How often the chosen sides win in all. Against NPCs players win more than half, so compare a move with this line, not with 50%.'],
        ['95% range', 'The bar around each dot. With few fights it’s wide. If it doesn’t touch the dashed line, the difference is probably real.'],
        ['▲ Strong / ▼ Weak', 'The whole 95% range is above / below the average. ● Even: it overlaps. ○ Few: under the minimum number of sides, so no win % yet.'],
        ['A word of caution', 'With 30+ moves, one or two will look Strong or Weak by luck alone. Check that it stays that way over a few weeks (the trend in the detail view) before changing it.'],
        ['Win % is not cause', 'A move good players pick will win more even if the move is average. Compare by rank, and look at “Used or not”: if winning sides use it as often as losing ones, it’s probably not the move.']),
      h('h2', null, 'Moves, cards, stances'),
      dl(['Moves', 'Pick = share of decks that had it. Win = sides that had it. Used = how often a deck with it actually used it.'],
        ['Cards', 'Play = plays per time drawn. Win = sides that played it. A card nobody plays when they draw it is weak or confusing.'],
        ['Stances', 'Used = share of sides that were in it at some point. Shifts and turns per fight show how long people stay.'],
        ['Per use', 'Damage is what the foe lost to it, its lobs included. Hazards, mines, reflections and comets aren’t credited to anything, so the totals are a little under the real damage.']),
      h('h2', null, 'How it gets here'),
      h('p', null, 'The bot (src/combat/dataSite.js) commits data/days/<day>.json, data/index.json and data/meta.json to this repo at 00:15 UTC. A mod can send now with .combatdata publish (today so far included) or rebuild every day with .combatdata publish all.'),
      h('p', null, SRC === 'demo' ? 'You’re looking at demo data. ' : '', h('a', { href: SRC === 'demo' ? './' : '?demo' }, SRC === 'demo' ? 'Back to the real data' : 'See the demo data (bot fights)')));
  }

  // ── controls and drawing ────────────────────────────────────────────────────
  function fillFilters() {
    const per = $('#f-period'), days = fileDays();
    const patches = [];
    days.forEach(d => (INDEX.days[d].patches || []).forEach(p => { const x = patches.find(y => y.id === p); if (x) x.to = d; else patches.push({ id: p, from: d, to: d }); }));
    per.replaceChildren(h('option', { value: '7' }, 'Last 7 days'), h('option', { value: '30' }, 'Last 30 days'), h('option', { value: '90' }, 'Last 90 days'), h('option', { value: 'all' }, 'All time'),
      ...patches.map(p => h('option', { value: `patch:${p.id}` }, `📦 ${p.id} (${fmtDay(p.from)} – ${fmtDay(p.to)})`)));
    if (![...per.options].some(o => o.value === state.period)) state.period = DEF.period;
    $('#f-rank').replaceChildren(h('option', { value: 'all' }, 'All ranks'), ...META.ranks.slice().reverse().map(r => h('option', { value: r.id }, `${r.emoji} ${r.name}`)));
  }
  function syncControls() {
    for (const k of ['period', 'mode', 'size', 'who', 'rank']) $(`#f-${k}`).value = state[k];
    $('#f-rank').disabled = state.who !== 'p';
    document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
  }
  function bind() {
    for (const k of ['period', 'mode', 'size', 'who', 'rank']) {
      $(`#f-${k}`).addEventListener('change', e => go({ [k]: e.target.value, ...(k === 'who' && e.target.value !== 'p' ? { rank: 'all' } : {}) }));
    }
    document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => go({ tab: b.dataset.tab, item: '', sort: DEF.sort, dir: DEF.dir })));
    addEventListener('hashchange', () => { state = readHash(); render(); });
    let lastW = innerWidth, t = null;
    addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (innerWidth !== lastW) { lastW = innerWidth; render(); } }, 200); });
  }

  let token = 0;
  async function render() {
    const my = ++token, main = $('#main');
    syncControls();
    hideTip();
    if (state.tab === 'help') { main.replaceChildren(helpView()); return; }
    const rg = range();
    if (!rg.days.length) { main.replaceChildren(emptyCard('No fights in this period yet.')); return; }
    main.classList.add('loading');
    try { await loadDays(rg.days); } catch (err) {
      if (my === token) { main.classList.remove('loading'); main.replaceChildren(emptyCard(`Couldn’t load the data (${err.message}). Try again in a minute.`)); }
      return;
    }
    if (my !== token) return;
    const agg = aggregate(rg);
    drawQueue = [];
    const view = state.tab === 'over' ? overview(agg) : itemsView(state.tab, agg);
    main.replaceChildren(...view);
    main.classList.remove('loading');
    drawQueue.forEach(f => f());
    if (state.item && document.getElementById('detail') && render.scrollTo !== state.item) { render.scrollTo = state.item; document.getElementById('detail').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  }

  function header() {
    const days = fileDays(), last = days[days.length - 1], partial = last && INDEX.days[last].partial;
    const made = INDEX.made ? new Date(INDEX.made).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) : null;
    $('#updated').textContent = [
      INDEX.through ? `Data through ${fmtDay(INDEX.through)}${partial ? `, plus ${fmtDay(last)} so far` : ''}` : partial ? `${fmtDay(last)} so far` : 'No days yet',
      made ? `sent ${made} UTC` : null, INDEX.patch ? `patch: ${INDEX.patch}` : null].filter(Boolean).join(' · ');
    if (SRC === 'demo') {
      const b = $('#banner'); b.hidden = false;
      b.replaceChildren('🧪 Demo data: bot-vs-bot fights made by src/combat/tools/siteDemo.js, not real players. ', h('a', { href: './' }, 'See the real data'));
    }
  }

  function themeButton() {
    $('#theme').addEventListener('click', () => {
      const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
      root.dataset.theme = dark ? 'light' : 'dark';
      try { localStorage.setItem('theme', root.dataset.theme); } catch (e) { /* private mode */ }
      render();
    });
  }

  async function boot() {
    themeButton();
    try {
      INDEX = await getJson(`${SRC}/index.json`, { cache: 'no-cache' });
      META = await getJson(`${SRC}/meta.json?v=${encodeURIComponent(INDEX.made || '')}`);
    } catch (err) {
      $('#updated').textContent = err.status === 404 ? 'No data yet' : 'Couldn’t load the data';
      $('#main').replaceChildren(h('div', { class: 'card empty' },
        h('p', null, err.status === 404 ? 'No data yet. The bot sends each finished day at 00:15 UTC once it’s set up and fights have been played (a mod can also type .combatdata publish).' : `Couldn’t load the data: ${err.message}`),
        SRC !== 'demo' ? h('p', null, h('a', { href: '?demo' }, 'Look around with demo data')) : null));
      document.querySelector('.filters').hidden = true;
      return;
    }
    C = Object.fromEntries(META.cols.map((c, i) => [c, i]));
    header();
    fillFilters();
    bind();
    render();
  }
  boot();
})();
