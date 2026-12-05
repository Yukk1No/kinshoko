import { spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { wallJourney } from "./journey.mjs";

const [before, after, fixture] = process.argv.slice(2).map(p => resolve(p));
const results = join(dirname(fixture), "native-results");
mkdirSync(results);
const variants = ["base-observe", "head-observe"];
for (const name of variants) cpSync(fixture, join(results, name), {recursive: true});
renameSync(fixture, join(results, "original"));
const logSteps = new Map([
  ["首屏：页面脚本开始执行", "entry"],
  ["首屏：资料库打开（“正在打开图库”结束）", "library"],
  ["首屏：图片墙拿到第一页", "page"],
  ["首屏：第 1 张缩略图显示", "thumbnail"],
]);
function timeline() {
  const fields = e => Object.fromEntries(["name", "startTime", "fetchStart", "requestStart", "responseStart",
    "responseEnd", "encodedBodySize", "decodedBodySize", "domInteractive", "domContentLoadedEventEnd",
    "loadEventEnd"].filter(k => k in e).map(k => [k, e[k]]));
  return {
    timeOrigin: performance.timeOrigin,
    document: fields(performance.getEntriesByType("navigation")[0]),
    assets: performance.getEntriesByType("resource").filter(r => new URL(r.name).pathname.startsWith("/assets/")).map(fields),
    commands: performance.getEntriesByType("resource").filter(r => new URL(r.name).hostname === "ipc.localhost").map(r => ({
      command: decodeURIComponent(new URL(r.name).pathname), start: r.startTime, end: r.responseEnd,
    })),
    firstContentfulPaint: performance.getEntriesByName("first-contentful-paint", "paint")[0]?.startTime,
  };
}
async function focusedCard() {
  const end = performance.now() + 60000;
  do {
    for (const card of document.querySelectorAll(".wall [data-wall-item]")) {
      const r = card.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || !card.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))) continue;
      if (!Array.from(card.querySelectorAll("img")).some(image => image.complete && image.naturalWidth > 0)) continue;
      card.focus({preventScroll: true});
      if (document.activeElement === card) return performance.now();
    }
    await new Promise(requestAnimationFrame);
  } while (performance.now() < end);
  throw new Error("No unobscured decoded focusable card");
}
function observeLargeSelection() {
  const records = [];
  window.__selectionRecords = records;
  window.addEventListener("keydown", function begin(event) {
    if (event.key !== "a" || !event.ctrlKey) return;
    window.removeEventListener("keydown", begin, true);
    for (const method of ["sort", "join", "map", "flatMap", "filter", "every"]) {
      const original = Array.prototype[method];
      Array.prototype[method] = function (...args) {
        if (this.length < 50_000) return original.apply(this, args);
        const start = performance.now();
        const result = original.apply(this, args);
        const end = performance.now();
        records.push({ method, length: this.length, start, end, stack: new Error().stack });
        return result;
      };
    }
    const original = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function(name, value) {
      if (name !== "data-selection") return original.call(this, name, value);
      const start = performance.now();
      const result = original.call(this, name, value);
      records.push({ method: "setAttribute", length: value.length, start, end: performance.now() });
      return result;
    };
  }, true);
  return true;
}
async function afterThumbnail(port, observeSelection) {
  const until = Date.now() + 10000;
  let target;
  do {
    const pages = await fetch("http://127.0.0.1:" + port + "/json/list").then(r => r.json()).catch(() => []);
    target = pages.find(p => p.type === "page" && /^https?:\/\/tauri\.localhost(?:\/|$)/.test(p.url));
    if (!target) await delay(50);
  } while (!target && Date.now() < until);
  if (!target) throw new Error("The fixture main WebView did not expose its timing target");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    await once(socket, "open", {signal: AbortSignal.timeout(5000)});
    let id = 0;
    async function evaluate(operation) {
      id++;
      const signal = AbortSignal.timeout(180000);
      const pending = once(socket, "message", {signal});
      socket.send(JSON.stringify({id, method: "Runtime.evaluate", params: {
        expression: "(" + operation + ")()", awaitPromise: true, returnByValue: true,
      }}));
      let [message] = await pending;
      let reply = JSON.parse(message.data);
      while (reply.id !== id) {
        [message] = await once(socket, "message", {signal});
        reply = JSON.parse(message.data);
      }
      if (reply.error || reply.result?.exceptionDetails || reply.result?.result?.value === undefined) {
        throw new Error("WebView measurement failed: " + JSON.stringify(reply));
      }
      return reply.result.result.value;
    }
    await evaluate(() => { performance.setResourceTimingBufferSize(4000); return true; });
    const stages = await evaluate(timeline);
    stages.focus = await evaluate(focusedCard);
    if (observeSelection) await evaluate(observeLargeSelection);
    stages.journey = await evaluate(wallJourney);
    stages.end = await evaluate(() => performance.now());
    if (observeSelection) stages.selectionRecords = await evaluate(() => window.__selectionRecords);
    stages.completedCommands = (await evaluate(timeline)).commands;
    stages.thumbnailRequests = await evaluate(() => performance.getEntriesByType("resource")
      .filter(r => new URL(r.name).hostname === "thumb.localhost")
      .map(r => ({ start: r.startTime, end: r.responseEnd, type: r.initiatorType })));
    return stages;
  } finally {
    socket.close();
  }
}

let port = 9570;
async function direct(variant, round) {
  const observing = true;
  const application = variant.startsWith("base-") ? before : after;
  const profile = variant;
  const start = Date.now();
  const app = spawn(application, [], {
    env: {
      ...process.env, KINSHOKO_DATA_DIR: join(fixture, "app"), KINSHOKO_SKIP_AUTOSTART: "1",
      KINSHOKO_INTERFACE_LANG: "en", WEBVIEW2_USER_DATA_FOLDER: join(results, "profile-" + profile),
      ...(observing && {WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port}),
    }, stdio: "inherit", windowsHide: true,
  });
  const exited = once(app, "exit");
  try {
    const logs = join(fixture, "app", "logs");
    while (Date.now() - start < 60000) {
      if (app.exitCode !== null) throw new Error("Application exited early: " + app.exitCode);
      const files = existsSync(logs) ? readdirSync(logs).filter(n => /^run-.*\.jsonl$/.test(n)) : [];
      const events = files.flatMap(n => readFileSync(join(logs, n), "utf8").split("\n").slice(0,-1))
        .filter(Boolean).map(line => JSON.parse(line)).filter(e => Date.parse(e.at) >= start);
      const marks = Object.fromEntries(events.filter(e => e.event === "took" && logSteps.has(e.step))
        .map(e => [logSteps.get(e.step), {ms: e.ms, received: Date.parse(e.at)-start}]));
      if (marks.thumbnail && marks.entry) {
        const webview = observing ? await afterThumbnail(port++, variant.startsWith("head-")) : null;
        const recorded = files.flatMap(n => readFileSync(join(logs,n),"utf8").split("\n").slice(0,-1))
          .filter(Boolean).map(line => JSON.parse(line)).filter(e => Date.parse(e.at) >= start);
        const native = recorded.filter(e => e.event === "took").map(e => ({step: e.step, ms: e.ms, end: Date.parse(e.at)-start}));
        const window = recorded.filter(e => ["appStarted", "mainWindowOpened", "windowCreated"].includes(e.event))
          .map(e => ({event: e.event, ms: e.ms, end: Date.parse(e.at)-start}));
        const data = {launchEpoch: start, marks, native, window, webview};
        writeFileSync(join(results, variant + "-" + round + ".json"), JSON.stringify(data, null, 2));
        console.log(variant, round, marks.entry.ms, webview?.document.responseStart);
        return;
      }
      await delay(50);
    }
    throw new Error("First thumbnail timed out");
  } finally {
    app.kill();
    await exited;
  }
}
for (let round = 0; round <= 8; round++) {
  const order = round % 2 ? variants : [...variants].reverse();
  for (const variant of order) {
    const saved = join(results, variant);
    renameSync(saved, fixture);
    try {
      await direct(variant, round);
    } finally {
      renameSync(fixture, saved);
    }
  }
}
