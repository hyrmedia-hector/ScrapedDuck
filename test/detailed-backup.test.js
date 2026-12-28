const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const list = [{ name: "Kyogre", image: "https://test.local/kyogre.png", canBeShiny: true }];
const blocks = {
  breakthrough: { name: "Kyogre", canBeShiny: true, image: "", list },
  communityday: { spawns: list, bonuses: [], bonusDisclaimers: [], shinies: [], specialresearch: [] },
  generic: { hasSpawns: true, hasFieldResearchTasks: false, description: "Backup" },
  gobattleleague: { description: "Backup", pokemon: list },
  maxbattles: { pokemon: list },
  raidbattles: { bosses: list, shinies: [] },
  raidhour: { pokemon: list },
};

// Runs a detail scraper against a page that fails, then combinedetails.js, in
// an empty work directory. Returns the published extraData.
async function publish(t, handler, extraData) {
  const server = http.createServer((_request, response) => {
    response.writeHead(503).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const cwd = process.cwd();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scrapedduck-"));
  t.after(() => {
    process.chdir(cwd);
    server.close();
    fs.rmSync(dir, { recursive: true });
  });
  fs.mkdirSync(path.join(dir, "files/temp"), { recursive: true });
  const event = { eventID: "event", eventType: "event", start: null, end: null, extraData: null };
  fs.writeFileSync(path.join(dir, "files/events.min.json"), JSON.stringify([event]));
  process.chdir(dir);
  t.mock.method(console, "error", () => {});

  const { get } = require(`../pages/detailed/${handler}`);
  await get(`http://127.0.0.1:${server.address().port}/`, "event", [
    { eventID: "other", extraData: null },
    { ...event, extraData },
  ]);
  execFileSync(process.execPath, [path.join(root, "combinedetails.js")], { stdio: "pipe" });
  return JSON.parse(fs.readFileSync("files/events.min.json", "utf8"))[0].extraData;
}

for (const [name, block] of Object.entries(blocks)) {
  test(`${name} republishes its backup when the page fails`, async (t) => {
    assert.deepEqual(await publish(t, name, { [name]: block }), { [name]: block });
  });

  test(`${name} publishes nothing when the backup has no block`, async (t) => {
    assert.equal(await publish(t, name, { other: {} }), null);
  });

  test(`${name} publishes nothing when the backup has no extra data`, async (t) => {
    assert.equal(await publish(t, name, null), null);
  });
}
