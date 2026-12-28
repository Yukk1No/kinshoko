import {createServer} from 'vite'
import {createRequire} from 'node:module'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import path from 'node:path'
const {chromium}=createRequire(import.meta.url)('playwright')
const dir=path.dirname(new URL(import.meta.url).pathname)
const version=process.argv[2]||'base'
assert(['base','trial'].includes(version))
const extraRun=process.argv[3]==='extra'
const out=dir+'/'+version+(extraRun?'/extra':'')
fs.mkdirSync(out,{recursive:true})
const read=f=>fs.readFileSync(dir+'/'+f,'utf8')
const server=await createServer({configFile:'design/prototype/main-window-material/vite.config.ts',server:{host:'127.0.0.1',port:0,strictPort:true,open:false,watch:null,hmr:false},plugins:[{
 name:'sample',enforce:'pre',load(id){
 if(version!=='base'&&id.endsWith('/src/styles.css'))return fs.readFileSync(id,'utf8').replace('./search/search-bar.css','../astra1229/source/search/search-bar.css')
 if(id.endsWith('/main-window-material/backend.ts'))return fs.readFileSync(id,'utf8')
 .replace(/export const groups = \[[\s\S]*?\n\];/,()=>read('sample.txt'))
 .replace(/workspace_browse: [\s\S]*?shared_tag_groups:/,'workspace_browse:browse,workspace_tag_groups:groupReply,shared_tag_groups:')
 .replace(/workspace_resolve: [\s\S]*?safe_mode:/,'workspace_resolve:solve,safe_mode:')
 if(version!=='base'&&id.includes('/src/')&&fs.existsSync(dir+'/source/'+id.split('/src/').at(-1)))return read('source/'+id.split('/src/').at(-1))
 }}]})
const profile=fs.mkdtempSync(dir+'/.profile-')
let browser
const sockets=p=>execFileSync('ss',['-Hlnpt','sport = :'+p],{encoding:'utf8'})
let port
try{
 await server.listen()
 port=server.httpServer.address().port
 const socket=sockets(port)
 console.log(socket)
 assert(socket.includes('127.0.0.1:'+port)&&socket.includes('pid='+process.pid+','))
 browser=await chromium.launchPersistentContext(profile,{executablePath:'/usr/bin/chromium',headless:true,args:['--disable-background-networking','--disable-dev-shm-usage','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],deviceScaleFactor:2,locale:'zh-CN',reducedMotion:'reduce'})
 console.log('Chromium',browser.browser().version(),execFileSync('pgrep',['-P',String(process.pid)],{encoding:'utf8'}))
 await browser.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:'+port+'/')?r.continue():r.abort())
 const page=browser.pages()[0]
 page.setDefaultTimeout(15000)
 const log=[]
 const save=()=>fs.writeFileSync(out+'/steps.json',JSON.stringify(log,null,2).replaceAll('http://127.0.0.1:'+port,'LOCAL').replaceAll(process.cwd(),'<root>'))
 page.on('console',m=>{if(m.type()!=='debug')log.push([m.type(),m.text()])})
 page.on('pageerror',e=>{console.log(e.message);log.push(['error',e.message])})
 const loc=s=>page.locator(s)
 const click=s=>loc(s).click()
 const key=k=>page.keyboard.press(k)
 const settle=()=>page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));})
 async function step(label,pic=false){
 await settle()
 const data=await page.evaluate(()=>({notes:[...document.querySelectorAll('.search-condition-scope,.search-condition-match')].map(n=>[n.textContent,getComputedStyle(n).fontSize,getComputedStyle(n).color,n.offsetWidth]),events:window.trace.splice(0),focus:document.activeElement.tagName+' '+document.activeElement.className,aria:document.activeElement.getAttribute('aria-label'),size:[innerWidth,innerHeight],box:[...document.querySelectorAll('.search-more-pop,.k-groups-pop')].map(x=>x.getBoundingClientRect().toJSON()),bar:document.querySelector('.search')?.innerText,popup:document.querySelector('.k-groups-pop,.search-more-pop')?.innerText,buttons:[...document.querySelectorAll('.group-any')].map(b=>[b.innerText,b.getAttribute('aria-pressed')]),text:document.body.innerText.slice(-120)}))
 log.push({label,...data});save()
 console.log(label,data.focus,data.bar?.replaceAll('\n',' '),data.events.map(e=>e.name==='browse'?e.result.length:'R'))
 if(pic)await page.screenshot({path:out+'/'+label+'.png',animations:'disabled'})
 return data
 }
 async function start(width,height,extra=''){
 await page.setViewportSize({width,height})
 await page.goto('http://127.0.0.1:'+port+'/design/prototype/main-window-material/?variant=now&deep&bar=0&'+extra,{waitUntil:"commit"})
 await loc('.topbar').waitFor({timeout:45000});if(await loc('.search-find').isVisible())await click('.search-find')
 await loc('.k-groups-btn').waitFor({timeout:45000}).catch(async e=>{console.log((await page.locator('body').innerText()).slice(0,500));throw e})
 await settle()
 }
 try{
 const flow=read(extraRun?'extra.txt':'flow.txt')
 await eval('(async()=>{'+flow+'})()')
 }finally{save()}
}finally{
 await browser?.close()
 await server.close()
 fs.rmSync(profile,{recursive:true})
 console.log('clean',!fs.existsSync(profile),port&&!sockets(port))
}
