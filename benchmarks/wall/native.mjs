// Run on an isolated Windows session with two release executables, tauri-driver
// on PATH, a matching Edge driver, and a freshly generated native fixture.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve, dirname } from "node:path";
import { createDriver } from "../../e2e/lib/driver.mjs";
import { startupMilestones } from "./startup.mjs";

const [before, after, edge, fixture] = process.argv.slice(2).map(p => resolve(p));
if (!fixture) throw new Error("Expected baseline.exe head.exe msedgedriver.exe and a cold fixture directory");
const expectedFixture = join(realpathSync(process.env.GITHUB_WORKSPACE), ".wall-run", "fixture");
if (process.env.GITHUB_ACTIONS !== "true" || realpathSync(fixture) !== expectedFixture) {
  throw new Error("Expected the CI job's generated fixture");
}
const results = join(dirname(fixture), "native-results");
mkdirSync(results);
const original = join(results, "original");
cpSync(fixture, original, { recursive: true });

// This function executes inside the actual application WebView.
async function measure(chunked) {
  const invoke = (name, args = {}) => window.__TAURI_INTERNALS__.invoke("plugin:library|" + name, args);
  const safeMode = await invoke("safe_mode");
  const query = {scope: {kind: "all"}, conditions: {conditions: []}, cursor: null, limit: 500, knownPlaceholders: [], stackSets: true};
  const times = {};
  const sample = async (name, call) => {
    const start = performance.now();
    const result = await call();
    (times[name] ??= []).push(performance.now() - start);
    return result;
  };
  const browse = q => invoke("workspace_browse", {query: q, safeMode});
  const select = args => invoke("workspace_select_all", {query, safeMode, ...args});
  const byteSize = x => new TextEncoder().encode(JSON.stringify(x)).length;
  const first = await sample("ordinaryPage", () => browse(query));
  if (first.images !== 100000 || first.cards.length !== 500) throw new Error("Unexpected fixture counts: " + first.images);
  const bytes = { page: byteSize(first) };
  let cursor = first.nextCursor;
  let unseenCard;
  for (let i = 0; i < 5; i++) {
    const next = await sample("ordinaryContinuation", () => browse({...query, cursor}));
    cursor = next.nextCursor;
    unseenCard = next.cards.at(-1);
  }
  const scroller = document.querySelector(".wall");
  const src = new URL(scroller.querySelector("[data-wall-item] img").src);
  src.pathname = "/" + [unseenCard.libraryId, unseenCard.imageId, 192].join("/");
  for (const cache of ["cold", "diskHot"]) {
    // Different browser URLs address the same derivative on disk.
    src.searchParams.set("bench", cache);
    await sample("thumbnailDecode_" + cache, async () => {
      const img = new Image();
      img.src = src.href;
      await img.decode();
    });
  }
  const frame = () => new Promise(requestAnimationFrame);
  const intervals = [];
  let prior = await frame();
  let noCards = 0, blankCards = 0, sampledCards = 0;
  const bounds = scroller.getBoundingClientRect();
  const scan = bounds.top + bounds.height / 2;
  for (let i = 0; i < 90; i++) {
    scroller.scrollTop += 320;
    const now = await frame();
    intervals.push(now - prior);
    prior = now;
    let count = 0;
    for (const card of scroller.querySelectorAll("[data-wall-item]")) {
      const r = card.getBoundingClientRect();
      if (r.top > scan || r.bottom <= scan || r.right <= bounds.left || r.left >= bounds.right) continue;
      count++;
      if (!card.querySelector(".card-placeholder") && !Array.from(card.querySelectorAll("img")).some(i => i.complete && i.naturalWidth)) blankCards++;
    }
    sampledCards += count;
    if (!count) noCards++;
  }
  const sorted = [...intervals].sort((a,b) => a-b);
  const p50 = sorted[Math.ceil(sorted.length * .5) - 1];
  const scroll = {p50, p95: sorted[Math.ceil(sorted.length * .95) - 1], sampledCards, blankCards, noCards,
    estimatedMissedRefreshes: intervals.reduce((sum, ms) => sum + Math.max(0, Math.round(ms/p50) - 1), 0)};
  const special = {...query, conditions: {conditions: [{negate: true, any: [{kind: "taggingUnfinished"}]}]}};
  const filterStart = Date.now();
  const filtered = await sample("filteredPage", () => browse(special));
  const filterEnd = Date.now();
  cursor = filtered.nextCursor;
  for (let i = 0; i < 5; i++) {
    if (!cursor) throw new Error("Filtered continuation unexpectedly ended");
    const next = await sample("filteredContinuation", () => browse({...special, cursor}));
    cursor = next.nextCursor;
  }
  for (const [operation, text, images] of [
    ["textSearch", "no-matching-label", 0],
    ["textRefinedMiss", "no-matching-label-x", 0],
    ["textFirstHit", "sample-999", 111],
    ["textRefinedHit", "sample-9999", 11],
  ]) await sample(operation, async () => {
    const conditions = await invoke("workspace_resolve", {safeMode, lang: "en", input: {
      exact: true, conditions: [{negate: false, any: [{kind: "text", text, dismissed: []}]}],
    }});
    const page = await browse({...query, conditions});
    if (page.images !== images) throw new Error("Unexpected text results: " + text + " " + page.images);
  });
  const selectedIds = Array.from({length: 10}, (_, i) => (1 + i * 7919).toString(16).padStart(64, "0"));
  const all = await sample("selectAll", async () => {
    if (!chunked) {
      const reply = await select({});
      bytes.all = byteSize(reply);
      return reply;
    }
    const cards = [];
    bytes.all = 0;
    bytes.largestSelectionFrame = 0;
    let start = null;
    do {
      const frame = await invoke("workspace_selection_chunk", {
        query: {...query, cursor: first.nextCursor, limit: 4096}, safeMode, start, compact: true, leadingCursor: true,
      });
      bytes.all += frame.byteLength;
      bytes.largestSelectionFrame = Math.max(bytes.largestSelectionFrame, frame.byteLength);
      // Keep the serial IPC control comparable and count every byte of the real
      // wire format. The ctrlAToToolbar sample below exercises the UI pipeline.
      const wire = new Uint8Array(frame);
      const body = wire[0] === 0x5b ? wire.subarray(wire.indexOf(0x0a) + 1) : wire;
      const stream = new Response(body).body.pipeThrough(new DecompressionStream("gzip"));
      const payload = await new Response(stream).json();
      const [next, libraries] = payload;
      for (const row of payload.at(-1)) {
        if (!Array.isArray(row)) {
          cards.push(row);
          continue;
        }
        const [id, width, height, adult, index, imageId] = row;
        const [libraryId, libraryName] = libraries[index];
        cards.push({id, width, height, adult, libraryId, imageId,
          sources: [{libraryId, libraryName, imageId, matches: true, deleted: false, unavailable: null}]});
      }
      start = next;
    } while (start);
    if (cards.length !== first.images) throw new Error("Incomplete chunked selection");
    return cards;
  });
  const requested = new Set(selectedIds);
  const leaves = cards => cards.flatMap(c => c.set?.pages ?? [c]);
  const expected = leaves(all).filter(c => requested.has(c.id)).map(c => c.id);
  if (expected.length !== 10) throw new Error("Selected fixture IDs missing");
  let reviewCount;
  for (let i = 0; i < 3; i++) {
    // Older commands ignore selectedIds, matching the full reply consumed by the old UI.
    const reply = await sample("reviewTen", () => select({selectedIds}));
    reviewCount = reply.length;
    bytes.review = byteSize(reply);
    const ids = leaves(reply).filter(c => requested.has(c.id)).map(c => c.id);
    if (JSON.stringify(ids) !== JSON.stringify(expected)) throw new Error("Review membership or order changed");
  }
  const heapBytes = performance.memory?.usedJSHeapSize;
  await sample("ctrlAToToolbar", async () => {
    const card = scroller.querySelector("[data-wall-item]");
    card.focus({preventScroll: true});
    card.dispatchEvent(new KeyboardEvent("keydown", {key:"a", code:"KeyA", ctrlKey:true, bubbles:true, cancelable:true}));
    const deadline = performance.now() + 30000;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      const count = document.querySelector(".selbar-float [role=toolbar] b");
      const text = count?.getAttribute("aria-label") ?? count?.textContent ?? "";
      if (text.replace(/\D/g, "") === String(first.images)) return;
    }
    throw new Error("Ctrl+A did not publish the full image count");
  });
  const filterRows = filtered.cards.map(c => [c.id, c.libraryId, c.imageId, c.set?.pages.map(p => p.id)]);
  return {times, bytes, reviewCount, scroll, heapBytes, filterStart, filterEnd, filterRows, filterTotal: filtered.images};
}

async function run(label, application, port, operation = measure) {
  const driverUrl = "http://127.0.0.1:" + port;
  const {wd, until, quitOwnApp} = createDriver({driverUrl, application, timeout: 180000, untilTimeout: 90000});
  const driver = spawn("tauri-driver", ["--port", String(port), "--native-port", String(port + 1), "--native-driver", edge], {
    env: {...process.env, KINSHOKO_DATA_DIR: join(fixture, "app"), KINSHOKO_SKIP_AUTOSTART: "1",
      KINSHOKO_INTERFACE_LANG: "en", WEBVIEW2_USER_DATA_FOLDER: join(results, label + "-webview")},
    windowsHide: true, stdio: "inherit",
  });
  let base;
  try {
    await until("driver", () => fetch(driverUrl + "/status").then(r => r.ok));
    const start = performance.now();
    const {sessionId} = await wd("POST", "/session", {capabilities: {alwaysMatch: {"tauri:options": {application}}}});
    const sessionMs = performance.now() - start;
    base = "/session/" + sessionId;
    const ready = await until("visible, decoded, focusable wall card", () => wd("POST", base + "/execute/sync", {
      script: `for (const card of document.querySelectorAll(".wall [data-wall-item]")) {
        const r = card.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || !card.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))) continue;
        if (!Array.from(card.querySelectorAll("img")).some(i => i.complete && i.naturalWidth > 0)) continue;
        card.focus({preventScroll:true});
        if (document.activeElement === card) return {navigationMs:performance.now(), navigationEpoch:performance.timeOrigin,
          splashExit:performance.getEntriesByName("startup-exit-start", "mark")[0]?.startTime ?? null,
          mounted:document.querySelectorAll(".wall [data-wall-item]").length};
      } return null;`, args: [],
    }), 90000, 40);
    ready.launchMs = performance.now() - start;
    await wd("POST", base + "/timeouts", {script: 180000});
    const chunks = true;
    const reply = await wd("POST", base + "/execute/async", {
      script: "const done = arguments[1]; (" + operation.toString() + ")(arguments[0]).then(x=>done({x}),e=>done({error:String(e?.stack??JSON.stringify(e))}));", args: [chunks],
    });
    if (reply.error) throw new Error(reply.error);
    const data = {ready, ...reply.x, elapsedMs: performance.now() - start};
    const exitEnd = await wd("POST", base + "/execute/sync", {
      script: 'return performance.getEntriesByName("startup-exit-end", "mark")[0]?.startTime ?? null', args: [],
    });
    data.startup = startupMilestones(join(fixture, "app", "logs"), performance.timeOrigin + start, ready, sessionMs, exitEnd);
    data.filterHash = createHash("sha256").update(JSON.stringify([data.filterTotal, data.filterRows])).digest("hex");
    delete data.filterRows;
    const logs = join(fixture, "app", "logs");
    data.filterEvents = readdirSync(logs).filter(name => /^run-.*\.jsonl$/.test(name))
      .flatMap(name => readFileSync(join(logs, name), "utf8").trimEnd().split("\n").filter(Boolean).map(line => JSON.parse(line)))
      .filter(event => Date.parse(event.at) >= data.filterStart - 1 && Date.parse(event.at) <= data.filterEnd + 1)
      .map(({at, event, step, ms, count, lock}) => ({at, event, step, ms, count, lock}));
    writeFileSync(join(results, label + ".json"), JSON.stringify(data, null, 2));
    console.log(label, JSON.stringify(data));
  } finally {
    if (base) await wd("DELETE", base).catch(() => {});
    quitOwnApp();
    driver.kill();
  }
}

let port = 4560;
for (let pair = 0; pair <= 8; pair++) {
  const baseFirst = (pair % 2 === 1) === (process.env.WALL_FILTER_ORDER === "base-first");
  for (const arm of baseFirst ? ["base", "head"] : ["head", "base"]) {
    if (realpathSync(fixture) !== expectedFixture) throw new Error("Refusing to reset outside the generated fixture");
    rmSync(fixture, {recursive: true, force: true, maxRetries: 8, retryDelay: 250});
    cpSync(original, fixture, {recursive: true});
    await run(arm + "-" + pair, arm === "base" ? before : after, port);
    port += 2;
  }
}
