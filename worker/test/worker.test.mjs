import assert from "node:assert/strict";
import test from "node:test";
import { convertV4MiniflareOptions, Miniflare, Response } from "miniflare";

const start = "2026-10-26T18:00:00-04:00";
const end = "2026-10-26T19:00:00-04:00";
const fixtures = {
  "/feeds/events.json": JSON.stringify([{ eventID: "raid-hour", start, end }]),
  "/events/": `<div class="events-list">
    <a class="event-item-link" href="/events/raid-hour/">
      <div class="event-item-wrapper raid-hour"><p>Raid Hour</p><h2>Kyogre</h2></div>
    </a>
    <a class="event-item-link" href="/events/raid-hour/"><h2>Duplicate</h2></a>
  </div>`,
  "/raid-bosses/": `<h2 class="header" data-tier="5"></h2>
    <div class="grid"><div class="card"><p class="name">Kyogre</p></div></div>`,
  "/eggs/": `<div class="egg-grid"><div class="pokemon-card"><p class="name">Pichu</p></div></div>`,
  "/research/": `<div class="task-category"><h2>Event Tasks</h2>
    <div class="task-list"><div class="task-item">
      <p class="task-text">Win a raid</p><div class="reward"></div>
    </div></div></div>`,
  "/rocket-lineups/": `<div class="rocket-profile"><p class="name">Cliff</p></div>`,
  "/promo-codes/": `<a href="https://store.pokemongo.com/offer-redemption?passcode=CODE">Redeem</a>`,
};

async function setup(t, overrides = {}) {
  const calls = [];
  const worker = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      scriptPath: ".wrangler/test/index.js",
      compatibilityDate: "2026-08-01",
      kvNamespaces: ["DATA"],
      bindings: { REFRESH_TOKEN: "test-token" },
      outboundService(request) {
        const path = new URL(request.url).pathname;
        calls.push(path);
        return overrides[path] ?? new Response(fixtures[path]);
      },
    }),
  );
  t.after(() => worker.dispose());
  const { DATA } = await worker.getBindings();
  const entry = await worker.getWorker();
  return {
    calls,
    cache: DATA,
    request: (path, init) => worker.dispatchFetch(`https://test.local${path}`, init),
    async schedule() {
      const result = await entry.scheduled({ cron: "*/10 * * * *" });
      assert.equal(result.outcome, "ok");
    },
  };
}

test("a scheduled run scrapes all six sources and preserves event times", async (t) => {
  const { calls, cache, schedule, request } = await setup(t);
  await schedule();
  assert.deepEqual(calls.sort(), Object.keys(fixtures).sort());
  const events = await cache.get("events", "json");
  assert.equal(events.length, 1);
  assert.equal(events[0].name, "Kyogre");
  assert.equal(events[0].start, start);
  assert.equal(events[0].end, end);
  assert.equal((await cache.get("raids", "json"))[0].tier, "5-Star Raids");
  assert.equal((await cache.get("eggs", "json"))[0].name, "Pichu");
  const [task] = (await cache.get("research", "json")).tasks;
  assert.equal(task.text, "Win a raid");
  assert.equal(task.type, "event");
  assert.equal((await cache.get("rocket-lineups", "json"))[0].name, "Cliff");
  assert.equal((await cache.get("promo-codes", "json"))[0].code, "CODE");

  const response = await request("/events.json?pretty");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
  assert.equal(await response.text(), JSON.stringify(events, null, 4));
});

test("failed sources keep their old values while other scrapes finish", async (t) => {
  const { cache, schedule } = await setup(t, {
    "/feeds/events.json": new Response('[{"eventID":"raid-hour","start":5}]'),
    "/raid-bosses/": new Response("unavailable", { status: 503 }),
    "/promo-codes/": new Response("<p>No codes</p>"),
  });
  const failed = ["events", "raids", "promo-codes"];
  for (const source of failed) await cache.put(source, '["old"]');
  await schedule();
  for (const source of failed) assert.equal(await cache.get(source), '["old"]');
  assert.equal((await cache.get("eggs", "json"))[0].name, "Pichu");
});

test("research rewards keep their names, quantities, combat power and shiny flag", async (t) => {
  const { cache, schedule } = await setup(t, {
    "/research/": new Response(`<div class="task-category"><h2>Catching Tasks</h2>
      <ul class="task-list"><li class="task-item">
        <span class="task-text"><span>Catch 5 Pokémon</span></span>
        <ul class="reward-list">
          <li class="reward" data-reward-type="encounter">
            <span class="reward-bubble"><img class="reward-image" src="/chansey.png">
              <span class="shiny-badge"><svg class="shiny-icon"></svg></span></span>
            <span class="reward-label"><span>Chansey</span></span>
            <span class="cp-values"><span class="max-cp"><div>Max CP</div> 763 </span>
              <span class="min-cp"><div>Min CP</div> 717 </span></span>
          </li>
          <li class="reward" data-reward-type="stardust">
            <span class="reward-label"><span>1,000 Stardust</span></span>
          </li>
          <li class="reward" data-reward-type="resource">
            <span class="reward-label">Poké Ball <span>×5</span></span>
          </li>
        </ul>
      </li></ul></div>`),
  });
  await schedule();
  assert.deepEqual((await cache.get("research", "json")).tasks[0].rewards, [
    {
      type: "encounter",
      name: "Chansey",
      image: "https://leekduck.com/chansey.png",
      canBeShiny: true,
      combatPower: { min: 717, max: 763 },
    },
    { type: "stardust", name: "1,000 Stardust", image: "", quantity: "1,000" },
    { type: "resource", name: "Poké Ball ×5", image: "", quantity: "5" },
  ]);
});

test("research tasks keep the category that contains them", async (t) => {
  const task = (text) => `<li class="task-item"><span class="task-text">${text}</span>
    <ul class="reward-list"><li class="reward"></li></ul></li>`;
  const { cache, schedule } = await setup(t, {
    "/research/": new Response(`
      <div class="task-category event-field-research"><h2>
        Winter Holiday Tasks
      </h2><ul class="task-list">${task("Hatch an Egg")}${task("Win a raid")}</ul></div>
      <div class="task-category"><h2>Event Tasks</h2>
        <ul class="task-list">${task("Make a friend")}</ul></div>
      <div class="task-category"><h2>Exploring Tasks</h2>
        <ul class="task-list">${task("Hatch an Egg")}${task("Hatch an Egg")}</ul></div>
      <div class="task-category"><h2>Unlisted Tasks</h2>
        <ul class="task-list">${task("Take a snapshot")}</ul></div>`),
  });
  await schedule();
  const { tasks } = await cache.get("research", "json");
  assert.deepEqual(
    tasks.map((task) => [task.type, task.text, task.rewards.length]),
    [
      ["event", "Hatch an Egg", 1],
      ["event", "Win a raid", 1],
      ["event", "Make a friend", 1],
      ["explore", "Hatch an Egg", 2],
      ["", "Take a snapshot", 1],
    ],
  );
});

test("every Rocket profile keeps its last slot", async (t) => {
  const slot = (name) =>
    `<div class="slot"><div class="shadow-pokemon" data-pokemon="${name}"></div></div>`;
  const { cache, schedule } = await setup(t, {
    "/rocket-lineups/": new Response(`
      <div class="rocket-profile"><p class="name">Cliff</p>
        ${slot("Aerodactyl")}${slot("Machamp")}${slot("Tyranitar")}</div>
      <div class="rocket-profile"><p class="name">Arlo</p>
        ${slot("Scyther")}${slot("Gyarados")}${slot("Dragonite")}</div>`),
  });
  await schedule();
  const names = (list) => list.map((pokemon) => pokemon.name);
  assert.deepEqual(
    (await cache.get("rocket-lineups", "json")).map((lineup) => [
      lineup.name,
      names(lineup.firstPokemon),
      names(lineup.secondPokemon),
      names(lineup.thirdPokemon),
    ]),
    [
      ["Cliff", ["Aerodactyl"], ["Machamp"], ["Tyranitar"]],
      ["Arlo", ["Scyther"], ["Gyarados"], ["Dragonite"]],
    ],
  );
});

test("a Rocket lineup name has plain spaces", async (t) => {
  const { cache, schedule } = await setup(t, {
    "/rocket-lineups/": new Response(`<div class="rocket-profile">
      <div class="name">Fire-type  Female&nbsp;Grunt </div></div>`),
  });
  await schedule();
  const [lineup] = await cache.get("rocket-lineups", "json");
  assert.equal(lineup.name, "Fire-type Female Grunt");
});

test("a successful page that is not the source page keeps the old values", async (t) => {
  const paths = Object.keys(fixtures).filter((path) => !path.startsWith("/feeds/"));
  const maintenance = "<html><body><h1>Down for maintenance</h1></body></html>";
  const { cache, schedule } = await setup(
    t,
    Object.fromEntries(paths.map((path) => [path, new Response(maintenance)])),
  );
  const sources = paths.map((path) => path.replaceAll("/", ""))
    .map((path) => (path === "raid-bosses" ? "raids" : path));
  for (const source of sources) await cache.put(source, '["old"]');
  await schedule();
  const stored = {};
  for (const source of sources) stored[source] = await cache.get(source, "json");
  assert.deepEqual(
    stored,
    Object.fromEntries(sources.map((source) => [source, ["old"]])),
  );
});

test("a source page that lists nothing publishes an empty result", async (t) => {
  const { cache, schedule } = await setup(t, {
    "/events/": new Response('<div class="events-list current-events"></div>'),
    "/raid-bosses/": new Response('<div class="raid-bosses"></div>'),
    "/eggs/": new Response('<ul class="egg-grid"></ul>'),
    "/research/": new Response('<div class="field-research-wrapper"></div>'),
    "/rocket-lineups/": new Response('<div class="rocket-lineups"></div>'),
  });
  for (const source of ["events", "raids", "eggs", "research", "rocket-lineups"])
    await cache.put(source, '["old"]');
  await schedule();
  for (const source of ["events", "raids", "eggs", "rocket-lineups"])
    assert.equal(await cache.get(source), "[]", source);
  assert.deepEqual(await cache.get("research", "json"), {
    breakthrough: null,
    tasks: [],
  });
});

test("only an authorized request can start a single refresh", async (t) => {
  const { calls, cache, request } = await setup(t);
  assert.equal((await request("/eggs")).status, 503);
  assert.equal((await request("/constructor")).status, 404);
  assert.equal((await request("/eggs/refresh", { method: "POST" })).status, 401);
  assert.deepEqual(calls, []);

  const result = await request("/eggs/refresh", {
    method: "POST",
    headers: { authorization: "Bearer test-token" },
  });
  assert.equal(result.status, 202);
  assert.deepEqual(await result.json(), { started: "eggs" });
  await t.waitFor(async () => {
    assert.equal((await cache.get("eggs", "json"))?.[0].name, "Pichu");
  });
  assert.deepEqual(calls, ["/eggs/"]);
});
