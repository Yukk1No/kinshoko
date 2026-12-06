// Separate observation after the unmodified release benchmark has uploaded its results.
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createDriver } from "../../e2e/lib/driver.mjs";
import { wallJourney } from "./journey.mjs";

const fixture = resolve(".wall-run/fixture");
const application = resolve("target/release/kinshoko.exe");
const driverUrl = "http://127.0.0.1:4628";
const {wd,until,quitOwnApp} = createDriver({driverUrl, application, timeout:180000, untilTimeout:90000});
const driver = spawn("tauri-driver", ["--port","4628","--native-port","4629","--native-driver",resolve("msedgedriver.exe")],{
  env:{...process.env, KINSHOKO_DATA_DIR: join(fixture,"app"), KINSHOKO_SKIP_AUTOSTART:"1", KINSHOKO_INTERFACE_LANG:"en", KINSHOKO_SELECTION_DIAGNOSTICS:"1", WEBVIEW2_USER_DATA_FOLDER:resolve(".wall-run/diagnostic-webview")},
  windowsHide:true,stdio:"inherit",
});

async function observe(journey) {
  window.measureFrozenSelection = true;
  let observer, count, key;
  const handler = e => {
    if (!e.ctrlKey || e.key!=="a") return;
    key=performance.now();
    observer = new MutationObserver(() => {
      const n = document.querySelector(".selbar-float [role=toolbar] b");
      if ((n?.getAttribute("aria-label") ?? n?.textContent ?? "").replace(/\D/g,"")==="100000") {
        count=performance.now(); observer.disconnect();
      }
    });
    observer.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["aria-label"]});
  };
  window.addEventListener("keydown",handler,true);
  const longTasks = [];
  const jobs = new PerformanceObserver(list => longTasks.push(...list.getEntries().map(x=>[x.startTime,x.duration])));
  jobs.observe({type:"longtask"});
  try {
    const result=await journey();
    await new Promise(requestAnimationFrame);
    const marks = performance.getEntriesByType("mark").filter(x=>x.name.startsWith("fs-")).map(x=>({name:x.name,afterKey:x.startTime-key,detail:x.detail}));
    const args = window.measureFrozenSelection;
    const start = performance.now();
    const summary = await window.__TAURI_INTERNALS__.invoke("plugin:library|workspace_selection_freeze",args);
    const idleRoundTrip = performance.now()-start;
    await window.__TAURI_INTERNALS__.invoke("plugin:library|workspace_selection_release",{handle:summary.handle,safeMode:args.safeMode});
    return {keyEpoch:performance.timeOrigin+key,domAfterKey:count-key,journey:result.times.ctrlAToVisibleSelection,marks,idleRoundTrip,longTasks:longTasks.filter(([at,ms])=>at+ms>=key-20).map(([at,ms])=>[at-key,ms])};
  } finally {
    observer?.disconnect(); jobs.disconnect(); window.removeEventListener("keydown",handler,true);
  }
}

function ready() {
  for(const card of document.querySelectorAll(".wall [data-wall-item]")){
    const r=card.getBoundingClientRect();
    if(r.width>0 && r.height>0 && card.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) && Array.from(card.querySelectorAll("img")).some(i=>i.complete && i.naturalWidth)){
      card.focus({preventScroll:true});return card===document.activeElement;
    }
  }
  return false;
}
try {
  await until("driver",()=>fetch(driverUrl+"/status").then(r=>r.ok));
  for (let sample=1;sample<=3;sample++) {
    let base;
    try {
      const {sessionId}=await wd("POST","/session",{capabilities:{alwaysMatch:{"tauri:options":{application}}}});
      base="/session/"+sessionId;
      await wd("POST",base+"/timeouts",{script:180000});
      await until("decoded and focusable card",()=>wd("POST",base+"/execute/sync",{script:"return ("+ready.toString()+")()",args:[]}));
      const result=await wd("POST",base+"/execute/async",{script:"const done=arguments[0]; ("+observe.toString()+")("+wallJourney.toString()+").then(v=>done({v}),e=>done({error:String(e?.stack??e)}))",args:[]});
      if(result.error) throw new Error(result.error);
      console.log("Selection diagnostic WebView",sample,JSON.stringify(result.v));
      const logs=join(fixture,"app","logs");
      const rows=readdirSync(logs).filter(n=>/^run-.*\.jsonl$/.test(n)).flatMap(n=>readFileSync(join(logs,n),"utf8").trimEnd().split("\n").filter(Boolean).map(s=>JSON.parse(s)));
      const events=rows.filter(x=>Date.parse(x.at)>=result.v.keyEpoch-15 && x.event==="took" && x.step?.startsWith("fs-"));
      console.log("Selection diagnostic native",sample,JSON.stringify(events.map(x=>({name:x.step,afterKey:Date.parse(x.at)-result.v.keyEpoch,ms:x.ms}))));
    } finally {
      if(base) await wd("DELETE",base).catch(()=>{});
      quitOwnApp();
    }
  }
} finally {driver.kill();}
