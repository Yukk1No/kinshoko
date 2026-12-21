import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import distribution from '@sparticuz/chromium';
const { build, preview } = await import(pathToFileURL(path.resolve('node_modules/vite/dist/node/index.js')));
const scene=process.env.SCENE, id=scene.split('-')[0], before=scene.includes('before');
const result={revision:process.env.REVISION,scene,observations:[],blocked:[],errors:[]};
if(!/^[a-z0-9-]+$/.test(scene)) throw Error('Invalid scene');
fs.mkdirSync('evidence',{recursive:true});
const write = () => fs.writeFileSync('evidence/'+scene+'.json',JSON.stringify(result,null,2));
const note = detail=>{result.observations.push(detail);console.log(JSON.stringify(detail));write()};
const fixtures=fs.readFileSync('src/App.fixtures.tsx','utf8');
fs.writeFileSync('src/visual-fixtures.tsx',fixtures.split('\n').filter(x=>/from "(?:@tauri-apps\/api\/event|\.\/test\/(?:backend|workspacePage))"/.test(x)).join('\n')+'\n'+fixtures.slice(fixtures.indexOf('export const info:'),fixtures.indexOf('/** Existing library-local')));
fs.copyFileSync(path.resolve(import.meta.dirname,'fixture.ts'),'fixture.ts');
fs.writeFileSync('visual.html','<!doctype html><html data-view="main" lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.ts"></script></body></html>');
await build({configFile:false,esbuild:false,oxc:{jsx:{runtime:'automatic'}},build:{target:'chrome131',reportCompressedSize:false,rolldownOptions:{input:path.resolve('visual.html')}},logLevel:'warn'});
const server=await preview({configFile:false,preview:{host:'127.0.0.1',port:4187}});
const base='http://127.0.0.1:4187';
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:await distribution.executablePath(),args:['--disable-gpu','--disable-background-networking','--disable-dev-shm-usage','--disable-extensions','--disable-sync','--no-first-run','--disable-default-apps','--no-sandbox']});
  result.browser=browser.version();console.log(result.browser);
  const ctx=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
  const page=await ctx.newPage();
  await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base){result.blocked.push(url.hostname);return route.abort()}
    if(url.pathname.startsWith('/art/')){
      const index=Number(url.pathname.match(/img(\d+)/)?.[1]??'1');
      return route.fulfill({path:path.resolve(import.meta.dirname,'art'+(index-1)%8+'.svg'),contentType:'image/svg+xml'});
    }
    return route.continue();
  });
  await page.addInitScript(()=>{window.__KINSHOKO_INTERFACE_LANG__=new URLSearchParams(location.search).get('lang')||'zh-CN';window.reviewLog=[]});
  page.on('pageerror',e=>{result.errors.push(e.message);console.error(e)});
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,290))});
  page.setDefaultTimeout(4100);
  const sel=s=>page.locator(s), by=(role,name)=>page.getByRole(role,{name,exact:true}), btn=name=>by('button',name), txt=name=>page.getByText(name,{exact:true}), key=k=>page.keyboard.press(k), ev=(fn,arg)=>page.evaluate(fn,arg), wait=(ms=420)=>page.waitForTimeout(ms);
  const go=async(q='',width=1280,height=800)=>{
    await page.setViewportSize({width,height});await page.goto(base+'/visual.html?'+q,{waitUntil:'load',timeout:25000});
    await sel('.rail').waitFor();await ev(()=>document.fonts.ready.then(()=>true));await wait(620);
  };
  const snap=async name=>{await wait(320);await page.screenshot({path:'evidence/'+scene+'-'+name+'.png',timeout:8000});note({name,...await ev(()=>({misses:window.misses,logs:window.reviewLog?.slice(-4),w:innerWidth,h:innerHeight}))})};
  const calls=async(...cmds)=>ev(cmds=>window.fake.calls().filter(c=>cmds.includes(c.command)),cmds);
  const sub=async(q='sub=1',width=1280,height=800)=>{
    await go(q,width,height);await sel('[data-section=subscriptions]').click();await wait(560);
    if(await btn('以后再说').count()){await btn('以后再说').click();await wait()}
  };
  try {
    const scenario=await import('./'+id+'.mjs');
    await scenario.default({scene,before,page,go,sub,snap,by,btn,txt,key,sel,ev,wait,note,calls,assert});
    assert.equal(result.blocked.length,0);
    assert.equal(result.errors.length,0);
  } catch(e) {
    note({failure:String(e).slice(0,720),...await ev(()=>({body:document.body.innerText.slice(0,540),focus:document.activeElement?.outerHTML.slice(0,220),names:[...document.querySelectorAll('button')].filter(b=>b.getBoundingClientRect().width).map(b=>b.ariaLabel||b.innerText).slice(0,45),calls:window.fake?.calls().slice(-7).map(c=>c.command)}))});
    await snap('debug');throw e;
  }
} finally {write();await browser?.close();await server.close()}
