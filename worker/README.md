# scrapedduck-api

Cloudflare Worker that scrapes leekduck.com on a cron and serves the JSON
through our own API. Replaces the GitHub Actions + `data` branch pipeline.

## Layout

- `src/index.ts` — scheduled handler (cron `*/10`) writes each scrape to KV;
  fetch handler serves `GET /:source` (+ `.json` suffix allowed, `?pretty`).
- `src/scrapers/` — HTMLRewriter ports of the old jsdom scrapers.
- On any scrape failure the previous KV value is left untouched: a scrape
  error never blanks the API. A page without the source's own elements, such
  as a 200 maintenance page, is a failure too.

## Sources

`events` `raids` `eggs` `research` `rocket-lineups` `promo-codes`

## Local checks

Run these commands in the `worker` directory.

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm test
```

Wrangler builds the Worker in dry-run mode. Miniflare runs the tests with
local KV storage and sample responses. The tests do not deploy the Worker
or send requests to Leek Duck.

## Deploy

```
pnpm exec wrangler kv namespace create DATA   # paste the id into wrangler.jsonc
pnpm exec wrangler deploy
```

Serves at `https://api.scrapeduck.hyrmedia.app` — a custom domain on the
hyrmedia.app zone (Cloudflare nameservers already host it), declared in
`wrangler.jsonc` with `custom_domain: true` so deploy creates the DNS record
and certificate automatically. `workers_dev` stays enabled so the
`*.workers.dev` preview URL also works before the domain resolves.

## Consumer cutover

Point the What's The Hundo worker's `EVENTS_URL`/`RAIDS_URL` at
`https://api.scrapeduck.hyrmedia.app/events` and `/raids` once this
is deployed. The JSON shapes match the old `data` branch files; timestamps in
`events` are passed through verbatim from Leek Duck's feed (see the comment in
`src/scrapers/events.ts` — this is the fix for the Mega Finale fault).

## Not ported (yet)

- `.ics` calendar generation (`combinedetails.js`) — the Hundo worker dropped
  its `.ics` consumer (ADR 0005); add if another consumer appears.
- Per-event `extraData` detail scrapes (`detailedscrape.js`) — `extraData` is
  `null` in v1. Port the detail scrapers (raid-hour bosses, max battles,
  community day, GBL) the same way when a consumer needs them.
