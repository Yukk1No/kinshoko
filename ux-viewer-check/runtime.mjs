import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {createRequire} from "node:module";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {art} from "../ux-viewer/art.mjs";
const requireApp=createRequire(resolve("package.json"));
const {chromium}=requireApp("playwright");
const {createServer}=await import(requireApp.resolve("vite"));
const port=14639, host="127.0.0.1", origin="http://"+host+":"+port;
export const base="48b4ac36dcae361c90c71d71d8790c1907ab4ee6";
export const proto="efdb09c463f3920c1483cf858d554e2c3224cea6";
export const hash=b=>createHash("sha256").update(b).digest("hex");
export const here=fileURLToPath(new URL(".",import.meta.url));
const files=["src/pixiv/PixivViewer.tsx","src/viewer/ViewerBar.tsx","src/viewer/ViewerShell.tsx","src/viewer/viewer.css"];
const exec=(bin,...args)=>execFileSync(bin,args,{encoding:"utf8"}).trim();
const sock=()=>exec("ss","-H","-ltnp","sport = :"+port);
const design="design/prototype/main-window-material";
// 只替换原型入口。真实 App、CSS 和后端样例模块都从当前工作树加载。
function fixture() {
  let loaded=false;
  const text=readFileSync(new URL("../ux-viewer/fixture.jsx",import.meta.url),"utf8");
  const extra=readFileSync(new URL("./cases.txt",import.meta.url),"utf8");
  const content=text.replaceAll('"../src/','"/src/').replaceAll('"../design/','"/design/')
    .replace('for (const [name, reply]',extra+"\nfor (const [name, reply]");
  assert(content.includes("sampleEdits"));
  return {
    plugin:{ name:"viewer-entry", enforce:"pre", load(id) {
      if(id.split("?")[0]!==resolve(design,"main.tsx")) return;
      loaded=true; return content;
    }},
    check(){assert(loaded)}
  };
}
export async function run(phase,test){
  assert(["before","after"].includes(phase));
  const ref=phase==="before"?base:proto;
  const source={};
  for(const file of files) {
    const bytes=readFileSync(file);
    assert.deepEqual(hash(bytes),hash(execFileSync("git",["show",ref+":"+file])),file);
    source[file]=hash(bytes);
  }
  // 不受原型文件和脚本影响，当前工作树本身就是被测前端。
  const rest=exec("git","diff","--name-only",base,"--","src","design", "package*.json").split("\n").filter(Boolean);
  for(const f of rest) assert(files.includes(f)||["src/viewer/ViewerBar.test.tsx","src/pixiv/PixivViewer.transition.test.tsx"].includes(f),f);
  assert.equal(sock(),"");
  const profile=mkdtempSync(resolve("node_modules/.viewer-review-"));
  let server,ctx,pid;
  const diagnostics={errors:[],missing:[],outside:[],console:[]},controls={};
  const entry=fixture();
  try {
    server=await createServer({configFile:resolve(design,"vite.config.ts"),plugins:[entry.plugin],
      server:{host,port,strictPort:true,open:false,hmr:false,watch:null},logLevel:"error"});
    await server.listen();
    assert(sock().includes(host+":"+port)&&sock().includes("pid="+process.pid+","));
    ctx=await chromium.launchPersistentContext(profile,{
      executablePath:process.env.CHROMIUM||exec("which","chromium"),headless:true,locale:"zh-CN",timezoneId:"UTC",
      viewport:{width:1280,height:800},deviceScaleFactor:2,hasTouch:true,serviceWorkers:"block",
      args:["--disable-background-networking","--disable-component-update"]
    });
    const owned=exec("ps","-eo","pid=,args=").split("\n").filter(l=>l.includes("--user-data-dir="+profile)&&!l.includes("--type="));
    assert.equal(owned.length,1); assert(owned[0].includes("--headless"));
    pid=Number(owned[0].trim().split(" ")[0]);
    const browser=ctx.browser().version();
    console.log("Vite",process.pid,host+":"+port,"Chromium",browser,pid,"DPR 2");
    const p=ctx.pages()[0];
    p.setDefaultTimeout(20000);
    const inputs={};
    await ctx.route("**/*",async route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin){diagnostics.outside.push(u.hostname);return route.abort()}
      if(!u.pathname.startsWith("/sample/"))return route.continue();
      if(await controls.intercept?.(u,route))return;
      const n=Number(u.pathname.match(/p(\d+)/)?.[1]||1);
      const body=art(n+(u.pathname.includes("/43/")?4:0));
      inputs[u.pathname]=hash(body);
      return route.fulfill({contentType:"image/svg+xml",body});
    });
    p.on("console",m=>{
      if(m.text().includes("no reply for"))diagnostics.missing.push(m.text().split("no reply for ")[1].split(" ")[0]);
      if(!["debug","info"].includes(m.type()))diagnostics.console.push([m.type(),m.text().slice(0,100)]);
    });
    p.on("pageerror",e=>diagnostics.errors.push(e.message));
    const calls=[];
    let current;
    async function collect(){
      if(!current) return;
      const data=await p.evaluate(()=>({
        commands:[...new Set(window.sample.calls.map(c=>c[0]))].sort(),
        selectedImages:window.sample.calls.filter(c=>c[0]==="image").map(c=>c[1]),
        edits:window.sampleEdits, missing:[...window.sample.missing]
      }));
      assert.deepEqual(data.missing,[]);
      calls.push({case:current,...data});
    }
    async function open(label,query,width,height){
      await collect(); current=label;
      await p.setViewportSize({width,height});await p.mouse.move(1,1);
      await p.goto(origin+"/"+design+"/?variant=now&"+query);
      await p.locator("[data-id=p1]").first().waitFor();
      await p.evaluate(()=>document.fonts.ready);
    }
    const result=await test({p,open,controls});
    await collect();
    entry.check();
    assert.deepEqual(diagnostics,{errors:[],missing:[],outside:[],console:[]});
    return {phase,browser,source,inputs,calls,diagnostics,...result};
  } finally {
    console.log("诊断", JSON.stringify(diagnostics).slice(0,700));
    try{await ctx?.close()} finally {
      await server?.close();
      rmSync(profile,{recursive:true,force:true});
      assert.equal(sock(),"");assert(!existsSync(profile)); if(pid)assert(!existsSync("/proc/"+pid));
      console.log("已核验端口释放、浏览器进程与独立配置清理");
    }
  }
}
