import {createRequire} from 'node:module'
import {join,resolve,sep} from 'node:path'
import {existsSync, mkdirSync} from 'node:fs'
import {scratch} from './build.mjs'
const {chromium}=createRequire(import.meta.url)('playwright')
export const launch=()=>chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',headless:true})
export const wait=(p,ms=580)=>p.waitForTimeout(ms)
export const cards='.k-toast:not([data-ending-style])'
export const visible=cards+':not([data-limited])'
export async function start(browser,key,scene,theme='light',width=640,extra=''){
 const dist=join(scratch,key,'dist')
 if(!existsSync(join(dist,'index.html'))) throw Error('build '+key)
 const p=await browser.newPage({deviceScaleFactor:2,viewport:{width,height:width===640?480:800},locale:scene==='welcome'?'en-US':'zh-CN',colorScheme:theme,timezoneId:'UTC',serviceWorkers:'block'})
 p.setDefaultTimeout(20000)
 p.issues=[]
 p.on('console',m=>{if(['error','warning'].includes(m.type())) p.issues.push(m.text().slice(0,230))})
 p.on('pageerror',e=>p.issues.push(String(e)))
 await p.route('**/*',r=>{
  const url=new URL(r.request().url())
  if(url.origin!=='http://127.0.0.1') {p.issues.push('external blocked');return r.abort()}
  if(url.pathname.startsWith('/__thumb/')){
   const n=Number(url.pathname.match(/p(\d+)-/)?.[1]??url.pathname.match(/s(\d+)/)?.[1]??3)
   const [,w,h]=url.pathname.match(/-(\d+)x(\d+)/)??[null,400,300]
   return r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><linearGradient id="g" x2="1" y2="1"><stop stop-color="hsl(${47*n%360},38%,72%)"/><stop offset="1" stop-color="hsl(${(47*n+38)%360},25%,40%)"/></linearGradient><rect width="100%" height="100%" fill="url(#g)"/></svg>`})
  }
  const path=resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname))
  if(!path.startsWith(dist+sep)||!existsSync(path)){p.issues.push('missing '+url.pathname);return r.abort()}
  return r.fulfill({path})
 })
 await p.addInitScript(()=>{
  window.hits=[]
  addEventListener('click',e=>{
   const el=e.target.closest('button,[role=menuitem],[role=option],.k-toast')??e.target
   window.hits.push([e.clientX,e.clientY,el.className?.baseVal??el.className,el.getAttribute('aria-label')||el.textContent.slice(0,40),e.isTrusted])
  },true)
 })
 await p.goto('http://127.0.0.1/?case='+scene+'&theme='+theme+(scene==='welcome'?'&lang=en':'')+(scene==='capture'?'&inspector=1':'')+extra)
 await p.waitForSelector(scene==='welcome'?'.welcome-choice':'.card',{timeout:5000}).catch(()=>{})
 await wait(p,740)
 return p
}
export async function dump(p){
 console.log(p.issues)
 console.log(await p.evaluate(()=>[document.body.innerText.slice(0,400),Array.from(document.querySelectorAll('button,[role=button],[role=menuitem],[role=option]')).filter(x=>x.offsetWidth).slice(0,65).map(x=>x.getAttribute('aria-label')||x.title||x.innerText||x.className).join('|'),[...new Set(window.calls?.map(c=>c.name))].join(' '),window.hits.slice(-5)]))
}
export async function layout(p,selector=visible+',.welcome-choice'){
 return p.locator(selector).evaluateAll(els=>els.map(e=>{
 const {x,y,width:w,height:h}=e.getBoundingClientRect()
 const top=document.elementFromPoint(x+w/2,y+h/2)
 return [e.innerText.slice(0,110),...[x,y,w,h].map(Math.round),e.contains(top)?'hit':top?.closest('button,.k-toast')?.className??top?.className??'outside']
 }))
}
