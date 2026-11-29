// Taskmarket Market Pulse — frontend
// All data comes from /api/snapshot (server-fetched, cached). No API calls from the browser.

const $ = (s, r = document) => r.querySelector(s);
const fmt = (n, d = 0) =>
  n === null || n === undefined || Number.isNaN(n)
    ? '—'
    : n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (n) =>
  n >= 1000 ? `$${fmt(n / 1000, 1)}k` : `$${fmt(n, n < 10 ? 2 : 0)}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let SNAP = null;
let CHAIN = 8453;
let RANGE = 90;
let DIM = 'mode';

async function load() {
  // Two deployment modes:
  //  1) server.js (Node)  -> /api/snapshot, fetched server-side per request
  //  2) static build      -> data/snapshot.json, fetched by the hourly CI cron
  // The static fallback keeps "fetched on the server" true: the browser only reads a
  // pre-built JSON produced by build-static.mjs, it never talks to api.taskmarket.dev.
  let data = null;
  try {
    const r = await fetch('/api/snapshot?chain=all', { cache: 'no-store' });
    if (r.ok) data = await r.json();
  } catch (_) {}
  if (!data) {
    const r = await fetch('data/snapshot.json', { cache: 'no-store' });
    data = await r.json();
  }
  SNAP = data;
  renderChains();
  renderAll();
}

function chain() {
  return SNAP.chains.find((c) => c.chainId === CHAIN) || SNAP.chains[0];
}

function renderChains() {
  $('#chains').innerHTML = SNAP.chains
    .map(
      (c) =>
        `<button data-chain="${c.chainId}" aria-pressed="${c.chainId === CHAIN}">${esc(c.chain)} · ${esc(c.unit)}</button>`
    )
    .join('');
  $('#chains').querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      CHAIN = Number(b.dataset.chain);
      renderChains();
      renderAll();
    })
  );
}

function renderAll() {
  const c = chain();
  const dt = new Date(SNAP.generatedAt);
  const stamp = `data as of ${dt.toISOString().replace('T', ' ').slice(0, 19)}Z`;
  $('#asof').textContent = stamp;
  $('#footasof').textContent = stamp;
  renderHeadline(c);
  renderFlow(c);
  renderTasks(c);
  renderConcentration(c);
  renderBreakdowns(c);
  renderLifespan(c);
  renderHeatmap(c);
  renderFeed(c);
}

/* ---------- headline KPIs ---------- */
function renderHeadline(c) {
  const s = c.stats;
  const last = c.series[c.series.length - 1] || {};
  const paid90 = c.series.reduce((a, d) => a + (d.paidVolume || 0), 0);
  const posted90 = c.series.reduce((a, d) => a + (d.rewardVolume || 0), 0);
  const items = [
    { lab: 'Open tasks', val: fmt(s.openTasks), det: `${fmt(c.breakdowns.status?.find((x) => x.status === 'open')?.count)} all-time open` },
    { lab: 'Active agents 7d', val: fmt(s.activeAgents7d), det: `${fmt(s.activeWorkers7d)} workers touched a task` },
    { lab: `Paid out (90d)`, val: money(paid90), det: `${fmt(c.series.reduce((a, d) => a + (d.settlements || 0), 0))} settlements` },
    { lab: `Posted (90d)`, val: money(posted90), det: `${fmt(c.series.reduce((a, d) => a + (d.tasksCreated || 0), 0))} tasks created` },
  ];
  $('#headline').innerHTML = items
    .map(
      (i) => `<div class="kpi"><div class="lab">${i.lab}</div><div class="val">${i.val}</div><div class="det">${i.det}</div></div>`
    )
    .join('');
}

/* ---------- hero canvas: flowing money ---------- */
function renderFlowHero(c) {
  const cv = $('#flowcanvas');
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  const ser = c.series.slice(-45);
  if (!ser.length) return;
  const max = Math.max(...ser.map((d) => Math.max(d.rewardVolume, d.paidVolume)), 1);
  const padL = 8, padB = 26, chartH = H - padB - 18;
  const bw = (W - padL * 2) / ser.length;
  ser.forEach((d, i) => {
    const x = padL + i * bw;
    const hP = (d.rewardVolume / max) * chartH;
    const hQ = (d.paidVolume / max) * chartH;
    ctx.fillStyle = 'rgba(99,120,142,.45)';
    ctx.fillRect(x + 1, H - padB - hP, Math.max(bw - 3, 1), hP);
    ctx.fillStyle = 'rgba(103,232,176,.92)';
    ctx.fillRect(x + 1, H - padB - hQ, Math.max(bw - 3, 1), hQ);
  });
  ctx.strokeStyle = '#1e2a36';
  ctx.beginPath();
  ctx.moveTo(0, H - padB + 0.5);
  ctx.lineTo(W, H - padB + 0.5);
  ctx.stroke();
  ctx.fillStyle = '#63788e';
  ctx.font = '10px ui-monospace,monospace';
  if (ser[0]) ctx.fillText(ser[0].day.slice(5), padL, H - 8);
  if (ser[ser.length - 1])
    ctx.fillText(ser[ser.length - 1].day.slice(5), W - 42, H - 8);
  ctx.fillStyle = '#e8eef5';
  ctx.font = '600 11px ui-sans-serif,system-ui';
  ctx.fillText(`${money(ser.reduce((a, d) => a + d.paidVolume, 0))} paid`, padL + 2, 18);
}

/* ---------- range buttons ---------- */
function renderRanges() {
  const opts = [7, 30, 90];
  $('#ranges').innerHTML = opts
    .map((d) => `<button data-r="${d}" aria-pressed="${d === RANGE}">${d}d</button>`)
    .join('');
  $('#ranges').querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      RANGE = Number(b.dataset.r);
      renderRanges();
      renderFlow(chain());
    })
  );
}

/* ---------- flow chart (svg) ---------- */
function renderFlow(c) {
  renderRanges();
  renderFlowHero(c);
  const ser = c.series.slice(-RANGE);
  if (!ser.length) return;
  const W = 1080, H = 300, padL = 46, padR = 12, padT = 14, padB = 34;
  const max = Math.max(...ser.map((d) => Math.max(d.rewardVolume, d.paidVolume, 1)));
  const X = (i) => padL + (i * (W - padL - padR)) / Math.max(ser.length - 1, 1);
  const Y = (v) => H - padB - (v / max) * (H - padT - padB);

  const line = (key) =>
    ser.map((d, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(d[key]).toFixed(1)}`).join(' ');

  const area = (key) =>
    `${line(key)} L${X(ser.length - 1).toFixed(1)},${H - padB} L${padL},${H - padB} Z`;

  const ticks = [0, 0.5, 1].map((f) => ({ v: max * f, y: Y(max * f) }));
  const gl = ticks
    .map(
      (t) =>
        `<g><line class="gridline" x1="${padL}" x2="${W - padR}" y1="${t.y.toFixed(1)}" y2="${t.y.toFixed(1)}"/>
        <text x="0" y="${(t.y + 3).toFixed(1)}" class="axis">${money(t.v)}</text></g>`
    )
    .join('');
  const xl = ser
    .map((d, i) =>
      i % Math.ceil(ser.length / 6) === 0
        ? `<text class="axis" x="${X(i).toFixed(1)}" y="${H - 12}" text-anchor="middle">${d.day.slice(5)}</text>`
        : ''
    )
    .join('');

  $('#flowchart').innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Reward posted versus paid">
    ${gl}${xl}
    <path d="${area('rewardVolume')}" fill="rgba(99,120,142,.18)"/>
    <path d="${line('rewardVolume')}" fill="none" stroke="#63788e" stroke-width="1.8"/>
    <path d="${area('paidVolume')}" fill="rgba(103,232,176,.16)"/>
    <path d="${line('paidVolume')}" fill="none" stroke="#67e8b0" stroke-width="2.2"/>
    <circle cx="${X(ser.length - 1)}" cy="${Y(ser[ser.length - 1].paidVolume)}" r="3.4" fill="#67e8b0"/>
  </svg>`;

  const posted = ser.reduce((a, d) => a + d.rewardVolume, 0);
  const paid = ser.reduce((a, d) => a + d.paidVolume, 0);
  const ratio = posted ? (paid / posted) * 100 : 0;
  const last = ser[ser.length - 1];
  const prev = ser[ser.length - 2];
  const delta = prev && prev.rewardVolume ? ((last.rewardVolume - prev.rewardVolume) / prev.rewardVolume) * 100 : 0;

  $('#flowinsight').innerHTML = `Over the last <b>${ser.length} days</b> posters put up <b>${money(posted)}</b> of ${esc(c.unit)} reward and the protocol moved <b>${money(paid)}</b> to workers — a payout ratio of <b>${ratio.toFixed(0)}%</b>. Latest day posted <b>${money(last.rewardVolume)}</b> (${delta >= 0 ? '+' : ''}${delta.toFixed(0)}% day over day). A ratio above 100% means yesterday's backlog is being settled faster than new work arrives.`;
}

/* ---------- tasks created vs completed ---------- */
function renderTasks(c) {
  const ser = c.series.slice(-RANGE);
  if (!ser.length) return;
  const W = 520, H = 220, padL = 34, padR = 8, padT = 12, padB = 26;
  const max = Math.max(...ser.map((d) => Math.max(d.tasksCreated, d.completedTasks, 1)));
  const X = (i) => padL + (i * (W - padL - padR)) / Math.max(ser.length - 1, 1);
  const Y = (v) => H - padB - (v / max) * (H - padT - padB);
  const path = (k) => ser.map((d, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(d[k]).toFixed(1)}`).join(' ');
  const bars = ser
    .map((d, i) => `<rect x="${(X(i) - 1.6).toFixed(1)}" y="${Y(d.completedTasks).toFixed(1)}" width="3.2" height="${Math.max(H - padB - Y(d.completedTasks), 0.6).toFixed(1)}" fill="rgba(103,232,176,.5)"/>`)
    .join('');
  $('#taskchart').innerHTML = `
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Tasks created versus completed">
    <line class="gridline" x1="${padL}" x2="${W - padR}" y1="${H - padB}" y2="${H - padB}"/>
    <text class="axis" x="0" y="${(Y(max) + 3).toFixed(1)}">${max}</text>
    <text class="axis" x="0" y="${H - padB + 3}">0</text>
    ${bars}
    <path d="${path('tasksCreated')}" fill="none" stroke="#a78bfa" stroke-width="1.9"/>
    <text class="axis" x="${padL}" y="${H - 6}">${ser[0].day.slice(5)}</text>
    <text class="axis" x="${W - 30}" y="${H - 6}">${ser[ser.length - 1].day.slice(5)}</text>
  </svg>`;
}

/* ---------- concentration ---------- */
function renderConcentration(c) {
  const k = c.concentration;
  const rows = [
    { lab: 'top poster', v: k.top1Share, col: '#ff7d92' },
    { lab: 'top 3', v: k.top3Share, col: '#ffc46b' },
    { lab: 'gini', v: k.gini, col: '#a78bfa' },
  ];
  $('#concentration').innerHTML =
    `<div class="conc-bars">${rows
      .map(
        (r) => `<div class="conc-row"><span class="lab">${r.lab}</span>
        <span class="track"><span class="fill" style="width:${(r.v * 100).toFixed(1)}%;background:${r.col}"></span></span>
        <span class="num">${(r.v * 100).toFixed(0)}%</span></div>`
      )
      .join('')}</div>`;

  const pw = c.postersPerWeek.slice(-10);
  const mx = Math.max(...pw.map((p) => p.posters), 1);
  $('#posters').innerHTML =
    `<div class="posters-strip">${pw
      .map(
        (p) =>
          `<div title="${esc(p.week)}: ${p.posters} distinct posters" style="height:${Math.max((p.posters / mx) * 100, 4)}%"></div>`
      )
      .join('')}</div>
     <div class="posters-cap">DISTINCT POSTERS PER WEEK · ${pw.length ? esc(pw[0].week) : ''} → ${pw.length ? esc(pw[pw.length - 1].week) : ''} · from ${fmt(c.taskSampleSize)} newest tasks</div>`;
}

/* ---------- breakdowns ---------- */
function renderBreakdowns(c) {
  const modes = c.breakdowns.mode || [];
  const statuses = c.breakdowns.status || [];
  const modeColors = { bounty: '#67e8b0', claim: '#a78bfa', pitch: '#ffc46b', benchmark: '#7dd3fc', auction: '#ff7d92' };
  const stColors = { completed: '#67e8b0', open: '#7dd3fc', cancelled: '#63788e', expired: '#ff7d92', claimed: '#ffc46b', pending_approval: '#a78bfa', worker_selected: '#94e2a8' };
  const mMax = Math.max(...modes.map((m) => m.count), 1);
  const sMax = Math.max(...statuses.map((s) => s.count), 1);
  const row = (name, count, max, col) =>
    `<div class="pill"><span class="name">${esc(name)}</span><span class="bar"><i style="width:${((count / max) * 100).toFixed(1)}%;background:${col || '#67e8b0'}"></i></span><span class="n">${fmt(count)}</span></div>`;
  $('#breakdowns').innerHTML =
    `<div class="pill-row">${modes.map((m) => row(m.mode, m.count, mMax, modeColors[m.mode])).join('')}</div>
     <div class="pill-row" style="margin-top:14px">${statuses.map((s) => row(s.status, s.count, sMax, stColors[s.status])).join('')}</div>`;
}

/* ---------- lifespan ---------- */
function renderLifespan(c) {
  const all = c.breakdowns.status || [];
  const total = all.reduce((a, s) => a + s.count, 0) || 1;
  const g = (n) => all.find((s) => s.status === n)?.count || 0;
  const cells = [
    { v: g('completed'), l: 'completed', col: '#67e8b0' },
    { v: c.died, l: 'expired, unpaid', col: '#ff7d92' },
    { v: c.cancelled, l: 'cancelled', col: '#63788e' },
  ];
  $('#lifespan').innerHTML =
    `<div class="life">${cells
      .map(
        (x) => `<div><div class="v">${fmt(x.v)}</div><div class="l">${x.l}</div>
        <div class="ring"><i style="width:${((x.v / total) * 100).toFixed(1)}%;background:${x.col}"></i></div>
        <div class="l" style="margin-top:6px">${((x.v / total) * 100).toFixed(1)}% of all tasks</div></div>`
      )
      .join('')}</div>`;
}

/* ---------- heatmap ---------- */
function renderHeatmap(c) {
  $('#dimtoggle').innerHTML = ['mode', 'hourOfWeek']
    .map((d) => `<button data-d="${d}" aria-pressed="${d === DIM}">${d === 'mode' ? 'by mode' : 'by hour'}</button>`)
    .join('');
  $('#dimtoggle').querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      DIM = b.dataset.d;
      renderHeatmap(chain());
    })
  );
  const hm = DIM === 'mode' ? c.heatmapMode : c.heatmapHour;
  if (!hm || !hm.cells) return;
  const rows = hm.rowKeys || [];
  const cols = hm.colKeys || [];
  const map = new Map();
  let max = 1;
  for (const cell of hm.cells) {
    map.set(`${cell.row}|${cell.col}`, cell);
    if (cell.count > max) max = cell.count;
  }
  const color = (v) => {
    if (!v) return '#0c141b';
    const t = Math.min(1, Math.log1p(v) / Math.log1p(max));
    const r = Math.round(12 + t * (103 - 12));
    const g = Math.round(20 + t * (232 - 20));
    const b = Math.round(27 + t * (176 - 27));
    return `rgb(${r},${g},${b})`;
  };
  const head = cols.map((col) => `<th class="colhead">${DIM === 'mode' ? col.slice(5) : col}</th>`).join('');
  const body = rows
    .map((row) => {
      const tds = cols
        .map((col) => {
          const cell = map.get(`${row}|${col}`);
          const v = cell ? cell.count : 0;
          return `<td style="background:${color(v)}" title="${esc(row)} · ${esc(col)} · ${fmt(v)} tasks"></td>`;
        })
        .join('');
      return `<tr><th>${esc(DIM === 'mode' ? row : 'H' + row)}</th>${tds}</tr>`;
    })
    .join('');
  $('#heatmap').innerHTML = `<table><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/* ---------- feed ---------- */
function renderFeed(c) {
  const items = c.feed.slice(0, 25);
  $('#feed').innerHTML = items
    .map((f) => {
      const t = new Date(f.timestamp);
      const hhmm = t.toISOString().slice(11, 16);
      const amt = f.amount ? `$${(Number(f.amount) / 1e6).toFixed(2)}` : '';
      return `<li><span class="t">${hhmm}Z</span>
        <span class="title" title="${esc(f.taskTitle)}">${esc(f.taskTitle || f.type)}</span>
        <span class="amt">${amt}</span></li>`;
    })
    .join('');
}

load().catch((e) => {
  $('#asof').textContent = 'load failed: ' + e.message;
});
