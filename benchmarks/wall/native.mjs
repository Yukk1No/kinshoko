// Run on an isolated Windows session with two release executables, tauri-driver
// on PATH, a matching Edge driver, and a freshly generated native fixture.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { join, resolve, dirname } from "node:path";
import { createDriver } from "../../e2e/lib/driver.mjs";
import { wallJourney } from "./journey.mjs";
import { startupMilestones } from "./startup.mjs";

const [before, after, edge, fixture, historical] = process.argv.slice(2).map(p => resolve(p));
if (!fixture) throw new Error("Expected baseline.exe head.exe msedgedriver.exe and a cold fixture directory");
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
  const filtered = await sample("filteredPage", () => browse(special));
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
        query: {...query, cursor: first.nextCursor, limit: 4096}, safeMode, start,
      });
      bytes.all += frame.byteLength;
      bytes.largestSelectionFrame = Math.max(bytes.largestSelectionFrame, frame.byteLength);
      const stream = new Response(frame).body.pipeThrough(new DecompressionStream("gzip"));
      const [next, chunk] = await new Response(stream).json();
      cards.push(...chunk);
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
  return {times, bytes, reviewCount, scroll, heapBytes};
}

async function run(label, application, port, operation = measure) {
  const driverUrl = "http://127.0.0.1:" + port;
  const {wd, until, quitOwnApp} = createDriver({driverUrl, application, timeout: 180000, untilTimeout: 90000});
  const driver = spawn("tauri-driver", ["--port", String(port), "--native-port", String(port + 1), "--native-driver", edge], {
    env: {...process.env, KINSHOKO_DATA_DIR: join(fixture, "app"), KINSHOKO_SKIP_AUTOSTART: "1",
      KINSHOKO_INTERFACE_LANG: "en", WEBVIEW2_USER_DATA_FOLDER: profile(label, "driver")},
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
    const chunks = label === "after" || (label === "before" && process.env.WALL_BASE_CHUNKS?.toLowerCase() === "true");
    const reply = await wd("POST", base + "/execute/async", {
      script: "const done = arguments[1]; (" + operation.toString() + ")(arguments[0]).then(x=>done({x}),e=>done({error:String(e?.stack??JSON.stringify(e))}));", args: [chunks],
    });
    if (reply.error) throw new Error(reply.error);
    const data = {ready, ...reply.x, elapsedMs: performance.now() - start};
    const marks = await wd("POST", base + "/execute/sync", {
      script: `const fields = entry => Object.fromEntries(["name", "startTime", "fetchStart", "workerStart",
          "domainLookupStart", "domainLookupEnd", "connectStart", "connectEnd", "requestStart", "responseStart",
          "responseEnd", "duration", "transferSize", "encodedBodySize", "decodedBodySize", "domInteractive",
          "domContentLoadedEventEnd", "loadEventEnd", "nextHopProtocol"].filter(k => k in entry).map(k => [k, entry[k]]));
        return {
        document: fields(performance.getEntriesByType("navigation")[0]),
        assets: performance.getEntriesByType("resource").filter(r => new URL(r.name).pathname.startsWith("/assets/") && r.startTime <= arguments[0]).map(fields),
        exit: performance.getEntriesByName("startup-exit-end", "mark")[0]?.startTime ?? null,
        paint: performance.getEntriesByName("first-paint", "paint")[0]?.startTime ?? null,
        content: performance.getEntriesByName("first-contentful-paint", "paint")[0]?.startTime ?? null,
        statusRequests: performance.getEntriesByType("resource").filter(r => r.name.includes("workspace_status"))
          .map(r => ({start: r.startTime, duration: r.duration})),
      }`, args: [ready.navigationMs],
    });
    data.startup = startupMilestones(join(fixture, "app", "logs"), performance.timeOrigin + start, ready, sessionMs, marks.exit);
    data.webview = marks;
    writeFileSync(join(results, label + ".json"), JSON.stringify(data, null, 2));
    console.log(label, JSON.stringify(data));
  } finally {
    if (base) await wd("DELETE", base).catch(() => {});
    quitOwnApp();
    driver.kill();
  }
}

let port = 4560;
const variants = {"base-fresh": before, "head-fresh": after, "base-warm": before, "head-warm": after};
const orders = [
  ["base-fresh", "head-warm", "head-fresh", "base-warm"],
  ["head-warm", "base-warm", "base-fresh", "head-fresh"],
  ["base-warm", "head-fresh", "head-warm", "base-fresh"],
  ["head-fresh", "base-fresh", "base-warm", "head-warm"],
];
const saved = label => join(results, "journey-fixture-" + label);
function profile(label, mode) {
  const name = label.includes("-warm-") ? label.split("-").slice(0, 2).join("-") : label;
  return join(results, mode + "-" + name + "-webview");
}
renameSync(fixture, saved("base-fresh"));
for (const label of Object.keys(variants).filter(k => k !== "base-fresh")) cpSync(original, saved(label), {recursive: true});
for (let round = 0; round <= 8; round++) {
  for (const label of orders[round % 4]) {
    renameSync(saved(label), fixture);
    try {
      await run(label + "-" + (round ? "restart-" + round : "initial"), variants[label], port, wallJourney);
      port += 2;
    } finally {
      renameSync(fixture, saved(label));
    }
  }
}

// Start the identical release binaries directly. No automation driver, remote
// debugging port, startup tracing or script injection is active in these samples.
const logSteps = new Map([
  ["首屏：页面脚本开始执行", "entry"],
  ["首屏：资料库打开（“正在打开图库”结束）", "library"],
  ["首屏：图片墙拿到第一页", "page"],
  ["首屏：第 1 张缩略图显示", "thumbnail"],
]);
async function direct(label, application) {
  const start = Date.now();
  const app = spawn(application, [], {
    env: {...process.env, KINSHOKO_DATA_DIR: join(fixture, "app"), KINSHOKO_SKIP_AUTOSTART: "1",
      KINSHOKO_INTERFACE_LANG: "en", WEBVIEW2_USER_DATA_FOLDER: profile(label, "direct")},
    windowsHide: true, stdio: "inherit",
  });
  const exited = once(app, "exit");
  try {
    const logs = join(fixture, "app", "logs");
    const until = start + 60000;
    while (Date.now() < until) {
      if (app.exitCode !== null) throw new Error("Premature exit in " + label + ": " + app.exitCode);
      const events = readdirSync(logs).filter(n => n.startsWith("run-") && n.endsWith(".jsonl"))
        .flatMap(n => readFileSync(join(logs, n), "utf8").split("\n").slice(0, -1))
        .filter(Boolean).map(line => JSON.parse(line)).filter(e => Date.parse(e.at) >= start);
      const timings = Object.fromEntries(events.filter(e => e.event === "took" && logSteps.has(e.step))
        .map(e => [logSteps.get(e.step), {fromNavigation: e.ms, receivedFromLaunch: Date.parse(e.at) - start}]));
      if (timings.thumbnail && timings.entry) {
        writeFileSync(join(results, label + ".json"), JSON.stringify(timings, null, 2));
        console.log(label, JSON.stringify(timings));
        return;
      }
      await new Promise(r => setTimeout(r, 150));
    }
    throw new Error("No thumbnail in direct launch " + label);
  } finally {
    app.kill();
    await exited;
  }
}
for (let round = 0; round <= 4; round++) {
  for (const label of orders[round % 4]) {
    renameSync(saved(label), fixture);
    try {
      await direct(label + "-direct-" + round, variants[label]);
    } finally {
      renameSync(fixture, saved(label));
    }
  }
}
