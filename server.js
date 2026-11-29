/**
 * Taskmarket Market Visualizer
 * ----------------------------
 * Read-only, server-side data fetch, cached >=60s, refreshed hourly.
 * Public data endpoints only (no key, no wallet).
 *
 * Run:  PORT=8099 node server.js
 * One-command deploy: ./deploy.sh
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const API = 'https://api.taskmarket.dev';
const CHAINS = [
  { id: 4217, name: 'Tempo', unit: 'OUSD', decimals: 6 },
  { id: 8453, name: 'Base', unit: 'USDC', decimals: 6 },
];
const CACHE_TTL_MS = 55 * 1000; // < 60s cache floor, refreshed hourly by cron
const PORT = process.env.PORT || 8099;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- fetch with timeout ----------
async function apiGet(p) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(API + p, {
      signal: ctrl.signal,
      headers: { accept: 'application/json', 'user-agent': 'tm-visualizer/1.0' },
    });
    if (!r.ok) throw new Error(`${p} -> HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// ---------- cache ----------
const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.val;
  const val = await fn();
  cache.set(key, { at: now, val });
  return val;
}

function toNum(v, dec = 6) {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  const n = Number(v);
  if (Number.isFinite(n)) return dec ? n / Math.pow(10, dec) : n;
  return 0;
}

// ---------- full snapshot for one chain ----------
async function fetchTasksPages(id, pages = 6) {
  let cursor = null;
  const all = [];
  for (let i = 0; i < pages; i++) {
    const q = `/api/tasks?chainId=${id}&sort=newest&limit=100` + (cursor ? `&cursor=${cursor}` : '');
    const d = await cached(`tp:${id}:${cursor || 'first'}`, () => apiGet(q));
    const list = d?.tasks || d?.items || (Array.isArray(d) ? d : []);
    all.push(...list);
    cursor = d?.nextCursor || d?.next_cursor || null;
    if (!cursor || !d?.hasMore) break;
  }
  return all;
}

async function snapshot(chain) {
  const id = chain.id;
  const [stats, breakdowns, ts, heatmapMode, heatmapHour, feed, taskList] = await Promise.all([
    cached(`stats:${id}`, () => apiGet(`/api/market/stats?chainId=${id}`)),
    cached(`bd:${id}`, () => apiGet(`/api/stats/breakdowns?chainId=${id}`)),
    cached(`ts:${id}`, () => apiGet(`/api/stats/platform-time-series?chainId=${id}&range=90d&bucket=day`)),
    cached(`hm:${id}:mode`, () =>
      apiGet(`/api/stats/activity-heatmap?chainId=${id}&range=30d&dimension=mode`)),
    cached(`hm:${id}:hour`, () =>
      apiGet(`/api/stats/activity-heatmap?chainId=${id}&range=30d&dimension=hourOfWeek`)),
    cached(`feed:${id}`, () => apiGet(`/api/stats/activity-feed?chainId=${id}&limit=25`)),
    cached(`tasks:${id}`, () => fetchTasksPages(id, 6)),
  ]);

  // distinct posters per ISO week, computed from the paginated task list (required view)
  const posterWeeks = new Map();
  for (const t of taskList) {
    const who = t.requester || t.requesterPubkey || t.requesterAgentId;
    const when = t.createdAt ? new Date(t.createdAt) : null;
    if (!who || !when || Number.isNaN(when.getTime())) continue;
    const wk = isoWeek(when);
    if (!posterWeeks.has(wk)) posterWeeks.set(wk, new Set());
    posterWeeks.get(wk).add(String(who).toLowerCase());
  }
  const postersPerWeek = [...posterWeeks.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([week, set]) => ({ week, posters: set.size }));

  // concentration: share of the week's reward volume posted by the top poster
  const byPoster = new Map();
  for (const t of taskList) {
    const who = t.requester || t.requesterPubkey || t.requesterAgentId;
    if (!who) continue;
    const k = String(who).toLowerCase();
    byPoster.set(k, (byPoster.get(k) || 0) + toNum(t.reward, chain.decimals));
  }
  const posterTotals = [...byPoster.values()].sort((a, b) => b - a);
  const posterSum = posterTotals.reduce((s, x) => s + x, 0) || 1;
  const concentration = {
    posters: posterTotals.length,
    top1Share: posterTotals.length ? posterTotals[0] / posterSum : 0,
    top3Share: posterTotals.slice(0, 3).reduce((s, x) => s + x, 0) / posterSum,
    gini: gini(posterTotals),
  };

  const series = (Array.isArray(ts) ? ts : []).map((d) => ({
    day: d.bucket,
    tasksCreated: d.tasksCreated ?? 0,
    completedTasks: d.completedTasks ?? 0,
    activeAgents: d.activeAgents ?? 0,
    newAgents: d.newAgents ?? 0,
    rewardVolume: toNum(d.rewardVolume, chain.decimals),
    paidVolume: toNum(d.paidVolume, chain.decimals),
    settlements: d.settlements ?? 0,
  }));

  // derived insight: time-to-decision and died tasks
  const died = (breakdowns?.status || []).find((s) => s.status === 'expired')?.count ?? 0;
  const cancelled = (breakdowns?.status || []).find((s) => s.status === 'cancelled')?.count ?? 0;

  return {
    chainId: id,
    chain: chain.name,
    unit: chain.unit,
    stats,
    breakdowns,
    series,
    heatmapMode,
    heatmapHour,
    feed: Array.isArray(feed?.items) ? feed.items : [],
    postersPerWeek,
    concentration,
    died,
    cancelled,
    taskSampleSize: taskList.length,
  };
}

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t - yStart) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(wk).padStart(2, '0')}`;
}

function gini(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const sum = s.reduce((a, b) => a + b, 0);
  if (sum === 0) return 0;
  let cum = 0;
  for (let i = 0; i < n; i++) cum += (i + 1) * s[i];
  return (2 * cum) / (n * sum) - (n + 1) / n;
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (url.pathname === '/api/snapshot') {
      const which = url.searchParams.get('chain') || 'all';
      const chains = which === 'all' ? CHAINS : CHAINS.filter((c) => String(c.id) === which);
      const out = await Promise.all(chains.map(snapshot));
      const body = JSON.stringify({
        generatedAt: new Date().toISOString(),
        source: API,
        endpoints: [
          '/api/market/stats', '/api/stats/breakdowns', '/api/stats/platform-time-series',
          '/api/stats/activity-heatmap', '/api/stats/activity-feed', '/api/tasks',
        ],
        chains: out,
      });
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=60',
        'access-control-allow-origin': '*',
      });
      return res.end(body);
    }

    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
    }

    // static
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
    const abs = path.join(PUBLIC_DIR, file);
    if (!abs.startsWith(PUBLIC_DIR) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('not found');
    }
    const ext = path.extname(abs).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'public, max-age=30' : 'public, max-age=300',
    });
    return res.end(fs.readFileSync(abs));
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: String(e.message || e) }));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`tm-visualizer on :${PORT}`);
});
