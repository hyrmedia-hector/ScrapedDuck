/// Entry point: cron scrapes every source into KV, HTTP serves it.
/// Routes: GET /:source (events|raids|eggs|research|rocket-lineups|promo-codes),
/// optional ?pretty. The Hundo worker reads these with a plain fetch.

import { Data, Effect, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import type { Env } from "./types";
import { scrapeEvents } from "./scrapers/events";
import { scrapeRaidBosses } from "./scrapers/raids";
import {
  scrapeEggs,
  scrapeResearch,
  scrapeRocketLineups,
  scrapePromoCodes,
} from "./scrapers/misc";

const SCRAPERS = {
  events: scrapeEvents,
  raids: scrapeRaidBosses,
  eggs: scrapeEggs,
  research: scrapeResearch,
  "rocket-lineups": scrapeRocketLineups,
  "promo-codes": scrapePromoCodes,
};
type Source = keyof typeof SCRAPERS;

const isSource = (s: string): s is Source => Object.hasOwn(SCRAPERS, s);
const SOURCES = Object.keys(SCRAPERS).filter(isSource);

/// Set with: pnpm exec wrangler secret put REFRESH_TOKEN
const authorized = (request: Request, env: Env): boolean => {
  const token = env.REFRESH_TOKEN;
  if (!token) return false;
  return request.headers.get("authorization") === `Bearer ${token}`;
};

export default {
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(refresh(env.DATA, SOURCES));
  },

  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    // POST /:source/refresh — run the scraper now, no cron wait.
    if (request.method === "POST" && url.pathname.endsWith("/refresh")) {
      if (!authorized(request, env)) {
        return json({ error: "unauthorized" }, 401);
      }
      const target = url.pathname
        .replace(/^\//, "")
        .replace(/\/refresh$/, "");
      if (!isSource(target)) {
        return json({ sources: SOURCES }, 404);
      }
      ctx.waitUntil(refresh(env.DATA, [target]));
      return json({ started: target }, 202);
    }

    const source = url.pathname.replace(/^\//, "").replace(/\.json$/, "");
    if (!isSource(source)) {
      return json({ sources: SOURCES }, 404);
    }

    return Effect.runPromise(
      serve(env.DATA, source, url.searchParams.has("pretty")),
    );
  },
};

class CacheError extends Data.TaggedError("CacheError")<{
  source: Source;
  operation: "get" | "put";
  cause: unknown;
}> {}

const decodeCache = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const serve = Effect.fn("serve")(function* (
  cache: KVNamespace,
  source: Source,
  pretty: boolean,
) {
  const cached = yield* Effect.tryPromise({
    try: () => cache.get(source),
    catch: (cause) => new CacheError({ source, operation: "get", cause }),
  });
  if (cached === null) {
    return json({ error: `${source} not yet scraped` }, 503);
  }

  const body = pretty
    ? JSON.stringify(yield* decodeCache(cached), null, 4)
    : cached;
  return new Response(body, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=300",
    },
  });
});

const scrapeAndStore = Effect.fn("scrapeAndStore")(function* (
  cache: KVNamespace,
  source: Source,
) {
  const data = yield* SCRAPERS[source];
  yield* Effect.tryPromise({
    try: () => cache.put(source, JSON.stringify(data)),
    catch: (cause) => new CacheError({ source, operation: "put", cause }),
  });
});

// Scope and recover each scrape separately. A failed scrape leaves its old
// value in KV and cannot cancel the other sources.
function refresh(cache: KVNamespace, sources: readonly Source[]): Promise<void> {
  return Effect.forEach(
    sources,
    (source) =>
      scrapeAndStore(cache, source).pipe(
        Effect.scoped,
        Effect.catchCause((cause) =>
          Effect.logError(`scrape ${source} failed`, cause),
        ),
      ),
    { concurrency: "unbounded", discard: true },
  ).pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
