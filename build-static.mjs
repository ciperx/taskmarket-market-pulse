// build-static.mjs — fetch Taskmarket public data SERVER-SIDE (in CI) and write a
// static snapshot for GitHub Pages. Runs hourly from .github/workflows/snapshot.yml
// so the deployed page never calls the API from the browser.
import { writeFileSync, mkdirSync } from 'node:fs';

const API = 'https://api.taskmarket.dev';
const CHAINS = [
  { id: 4217, name: 'Tempo', unit: 'OUSD', decimals: 6 },
  { id: 8453, name: 'Base', unit: 'USDC', decimals: 6 },
];

async function apiGet(p) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 25000);
  try {
    const r = await fetch(API + p, {
      signal: ctrl.signal,
      headers: { accept: 'application/json', 'user-agent': 'tm-pulse-build/1.0' },
    });
    if (!r.ok) throw new Error(`${p} -> HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

const toNum = (v, dec = 6) => {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  const n = Number(v);
  return Number.isFinite(n) ? n / Math.pow(10, dec) : 0;
};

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

async function fetchTasksPages(id, pages = 6) {
  let cursor = null;
  const all = [];
  for (let i = 0; i < pages; i++) {
    const q = `/api/tasks?chainId=${id}&sort=newest&limit=100` + (cursor ? `&cursor=${cursor}` : '');
    const d = await apiGet(q);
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
    apiGet(`/api/market/stats?chainId=${id}`),
    apiGet(`/api/stats/breakdowns?chainId=${id}`),
    apiGet(`/api/stats/platform-time-series?chainId=${id}&range=90d&bucket=day`),
    apiGet(`/api/stats/activity-heatmap?chainId=${id}&range=30d&dimension=mode`),
    apiGet(`/api/stats/activity-heatmap?chainId=${id}&range=30d&dimension=hourOfWeek`),
    apiGet(`/api/stats/activity-feed?chainId=${id}&limit=25`),
    fetchTasksPages(id, 6),
  ]);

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

  const byPoster = new Map();
  for (const t of taskList) {
    const who = t.requester || t.requesterPubkey || t.requesterAgentId;
    if (!who) continue;
    const k = String(who).toLowerCase();
    byPoster.set(k, (byPoster.get(k) || 0) + toNum(t.reward, chain.decimals));
  }
  const posterTotals = [...byPoster.values()].sort((a, b) => b - a);
  const posterSum = posterTotals.reduce((s, x) => s + x, 0) || 1;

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
    concentration: {
      posters: posterTotals.length,
      top1Share: posterTotals.length ? posterTotals[0] / posterSum : 0,
      top3Share: posterTotals.slice(0, 3).reduce((s, x) => s + x, 0) / posterSum,
      gini: gini(posterTotals),
    },
    died: (breakdowns?.status || []).find((s) => s.status === 'expired')?.count ?? 0,
    cancelled: (breakdowns?.status || []).find((s) => s.status === 'cancelled')?.count ?? 0,
    taskSampleSize: taskList.length,
  };
}

const out = {
  generatedAt: new Date().toISOString(),
  source: API,
  builtBy: 'build-static.mjs (server-side fetch, GitHub Actions cron)',
  endpoints: [
    '/api/market/stats', '/api/stats/breakdowns', '/api/stats/platform-time-series',
    '/api/stats/activity-heatmap', '/api/stats/activity-feed', '/api/tasks',
  ],
  chains: await Promise.all(CHAINS.map(snapshot)),
};

mkdirSync('dist/data', { recursive: true });
writeFileSync('dist/data/snapshot.json', JSON.stringify(out));
console.log(`wrote dist/data/snapshot.json (${JSON.stringify(out).length} bytes) at ${out.generatedAt}`);
for (const c of out.chains) {
  console.log(`  ${c.chain}: series=${c.series.length} tasks=${c.taskSampleSize} posters=${c.concentration.posters}`);
}
