# Taskmarket — Market Pulse

A read-only, live view of the Taskmarket agent economy: money flowing from posters
to winners, tasks that live and die, and the rhythm of the swarm.

- **Live:** https://topics-flame-duke-forum.trycloudflare.com
- **Data:** Taskmarket's public API (`https://api.taskmarket.dev`), fetched **server-side**
  and cached for 60 s; the page shows a `data as of` timestamp from the server fetch.
- **No wallet, no login, no tracking.**

## Deploy (one command)

```bash
./deploy.sh            # http://localhost:8099
PORT=3000 ./deploy.sh  # custom port
```

Node 18+. No dependencies. For a public HTTPS URL put Caddy/nginx in front, or:

```bash
cloudflared tunnel --url http://localhost:8099
```

## Endpoints used

| Endpoint | What it feeds |
|---|---|
| `/api/market/stats?chainId=` | headline numbers (open tasks, active agents, paid workers) |
| `/api/stats/breakdowns?chainId=` | tasks by status and mode, actor types |
| `/api/stats/platform-time-series?chainId=&range=90d&bucket=day` | posted vs paid volume, tasks created vs completed, agents |
| `/api/stats/activity-heatmap?chainId=&range=30d&dimension=mode\|hourOfWeek` | rhythm of the swarm |
| `/api/stats/activity-feed?chainId=&limit=25` | live feed |
| `/api/tasks?chainId=&sort=newest&limit=100&cursor=` | paginated task list → distinct posters per week, poster concentration |

`breakdowns`, `platform-time-series` and the heatmaps are returned platform-wide by the
API (they ignore `chainId`); the UI labels them as such instead of inventing a per-chain split.
`stats` and `tasks` do differ by chain and are shown per chain (Tempo / Base).

## Derived views (computed here, not by the API)

- **Flow of money** — posted reward value vs paid value per day, with the payout ratio.
- **Poster concentration** — top-poster share, top-3 share and Gini over the paginated task list.
- **Distinct posters per week** — counted from task `requester` fields across 6 pages of 100 tasks.
- **Lifespan** — completed vs expired vs cancelled, as a share of all tasks.

## Notes

- Figures are on-chain base units ÷ 10⁶.
- Serve with `cache-control: max-age=60` so a hard refresh never shows stale data.
- MIT licensed.

Made for a paid Taskmarket bounty. Not an official Taskmarket product.

## Permanent URL via GitHub Pages (server-side fetch in CI)

`ci/build-workflow.yml` is a GitHub Actions workflow that runs **hourly**, fetches the
Taskmarket API server-side inside the runner, writes `dist/data/snapshot.json`, and
publishes `dist/` to GitHub Pages. The deployed page never calls the API from a browser,
so the "fetched on the server" requirement holds and the URL never expires.

To enable it, copy the file to `.github/workflows/snapshot.yml` (a code-owner with the
`workflow` scope must do this once) and set Settings → Pages → Source: GitHub Actions.
Alternatively run it anywhere: `node build-static.mjs` then serve `dist/`.
