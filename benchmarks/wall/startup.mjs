import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// These are the five existing log_timing events in release builds. Only numeric
// milestones from this fixture and process go into the benchmark artifact.
const pageSteps = new Map([
  ["首屏：页面脚本开始执行", "script"],
  ["首屏：资料库打开（“正在打开图库”结束）", "library"],
  ["首屏：图片墙拿到第一页", "firstPage"],
  ["首屏：第 1 张缩略图显示", "firstThumbnail"],
  ["首屏：第 20 张缩略图显示", "twentyThumbnails"],
]);

export function startupMilestones(logs, launchEpoch, ready, sessionMs, exitEnd) {
  const events = readdirSync(logs)
    .filter(name => /^run-.*\.jsonl$/.test(name))
    .flatMap(name => readFileSync(join(logs, name), "utf8").trimEnd().split("\n").filter(Boolean).map(line => JSON.parse(line)))
    .filter(e => Date.parse(e.at) >= Math.floor(launchEpoch));
  const event = name => events.find(e => e.event === name);
  const windowCreated = events.find(e => e.event === "windowCreated" && e.window === "main");
  const appStarted = event("appStarted");
  const windowOpened = event("mainWindowOpened");
  const steps = Object.fromEntries(events
    .filter(e => e.event === "took" && pageSteps.has(e.step))
    .map(e => [pageSteps.get(e.step), e.ms]));
  if (!appStarted || !windowOpened || !windowCreated || !["script", "library", "firstPage", "firstThumbnail"].every(k => Number.isFinite(steps[k]))) {
    throw new Error("Incomplete native wall startup milestones: " + JSON.stringify({app: !!appStarted, window: !!windowOpened, built: !!windowCreated, steps}));
  }
  const snapshot = events.find(e => e.event === "took" && e.step === "wall-restart-snapshot");
  if (!snapshot) throw new Error("Missing actual workspace snapshot");
  const navigation = ready.navigationEpoch - launchEpoch;
  return {
    actualSnapshotDuration: snapshot.ms,
    actualSnapshotEnd: Date.parse(snapshot.at) - launchEpoch,
    firstBrowseSnapshotDuration: events.find(e => e.event === "took" && e.step === "浏览：取快照")?.ms ?? null,
    firstBrowseLockWait: events.find(e => e.event === "took" && e.step === "浏览：等资源锁")?.ms ?? null,
    firstBrowsePageDuration: events.find(e => e.event === "took" && e.step === "浏览：一页")?.ms ?? null,
    firstOpenAndCheck: events.find(e => e.event === "took" && e.step === "打开资料库：打开并核对可见性")?.ms ?? null,
    appLogStarted: Date.parse(appStarted.at) - launchEpoch,
    windowBuildStarted: Date.parse(windowOpened.at) - launchEpoch,
    windowBuildFinished: Date.parse(windowCreated.at) - launchEpoch,
    windowBuildDuration: windowCreated.ms,
    sessionReturned: sessionMs,
    navigation,
    ...Object.fromEntries(Object.entries(steps).map(([name, ms]) => [name, navigation + ms])),
    splashExitStarted: ready.splashExit === null ? null : navigation + ready.splashExit,
    splashExitFinished: exitEnd === null ? null : navigation + exitEnd,
    cardTookFocus: navigation + ready.navigationMs,
    driverReceivedFocus: ready.launchMs,
  };
}
