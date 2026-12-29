const {chromium}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),{execFileSync:exec}=require('node:child_process')
const phase=process.argv[2]
if (!['before','after'].includes(phase)) throw Error('usage: node ux-library/folder-visibility/run.cjs before|after [p2|safety|limits|pair|bulk|review]')
const base=__dirname, port=14731,host='127.0.0.1',origin='http://'+host+':'+port
const output=path.join(base,phase)
const listen=()=>exec('ss',['-Hltnp','sport = :'+port],{encoding:'utf8'}).trim()
async function run(){
 if(listen())throw Error('port in use')
 const {createServer}=await import(require('node:url').pathToFileURL(require.resolve('vite',{paths:[process.cwd()]})).href)
 const temp=fs.mkdtempSync(path.join(base,'.profile-'))
 const diagnostics=[],missed=new Set(),counts={}
 let server,browser,p
 try{
 fs.mkdirSync(output,{recursive:true})
 server=await createServer({root:process.cwd(),configFile:'design/prototype/main-window-material/vite.config.ts',server:{host,port,strictPort:true,open:false,watch:null,hmr:false},plugins:[{
 name:'sample',enforce:'pre',
 transform(code,id){if(id.endsWith('/main-window-material/backend.ts'))return code+'\n'+fs.readFileSync(path.join(base,'../fixture.ts'),'utf8')+'\n'+fs.readFileSync(path.join(base,'../folder-result/cases.ts'),'utf8')+'\n'+fs.readFileSync(path.join(base,'../folder-review/review.ts'),'utf8')+'\n'+fs.readFileSync(path.join(base,'../folder-limits/limits.ts'),'utf8')+'\n'+fs.readFileSync(path.join(base,'visibility.ts'),'utf8')},
 configureServer(s){s.middlewares.use((req,res,next)=>{
 const m=req.url.match(/^\/__thumb\/.*p(\d+)-(\d+)x(\d+)/)
 if(!m)return next()
 res.setHeader('Content-Type','image/svg+xml')
 res.end(require('../studies.cjs')(...m.slice(1).map(Number)))})}
 }]})
 await server.listen()
 const bound=listen()
 console.log(bound)
 if(!bound.includes(host+':'+port)||!bound.includes('pid='+process.pid+','))throw Error('unexpected listener')
 browser=await chromium.launchPersistentContext(temp,{executablePath:process.env.CHROME||'/usr/bin/chromium',headless:true,deviceScaleFactor:2,locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1280,height:800},args:['--disable-background-networking','--disable-component-update','--no-first-run']})
 console.log('Chromium',browser.browser()?.version(),exec('ps',['-eo','pid,args'],{encoding:'utf8'}).split('\n').filter(x=>x.includes('--user-data-dir='+temp)&&!x.includes('--type=')).map(s=>s.trim().split(' ')[0]))
 await browser.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
 p=browser.pages()[0]
 await p.addInitScript(url=>{if(location.origin===url)localStorage.clear()},origin)
 p.setDefaultTimeout(15000)
 p.on('console',m=>{counts[m.type()]=(counts[m.type()]||0)+1;if(!['debug','info'].includes(m.type()))diagnostics.push([m.type(),m.text().slice(0,240)])})
 p.on('pageerror',e=>diagnostics.push(['pageerror',e.message]))
 const loc=s=>p.locator(s),txt=t=>p.getByText(t,{exact:true}),role=(r,name)=>p.getByRole(r,{name,exact:true}),btn=n=>role('button',n),key=k=>p.keyboard.press(k),wait=n=>p.waitForTimeout(n)
 const check=(msg,ok)=>{console.log(ok?'OK':'DIFF',msg);if(!ok)throw Error(msg)}
 const one=loc('[data-id^="p1-"]').first(),two=loc('[data-id^="p2-"]').first()
 const inspect=()=>p.evaluate(()=>({reads:['workspace_sidebar','workspace_directories'].map(cmd=>audit.calls.filter(c=>c.cmd===cmd).length),missing:audit.missing(),selected:[...document.querySelectorAll('[data-id][aria-selected=true]')].map(x=>x.dataset.id),focus:document.activeElement.getAttribute('aria-label')||document.activeElement.className||document.activeElement.tagName,active:document.activeElement.getAttribute('aria-activedescendant'),writes:audit.calls.filter(c=>c.cmd.includes('move_to_folder')),members:Object.entries(audit.members()).slice(0,2)}))
 const report=async()=>{const data=await inspect();data.missing.forEach(x=>missed.add(x));console.log(JSON.stringify({...data,selected:data.selected.slice(0,2),writes:data.writes.map(({cmd,args})=>[cmd,args.libraryId,args.folderId,args.from,args.targets.length,args.targets[0]])}));return data}
 const goto=async(width=1280,height=800,query='')=>{
 if(p.url().startsWith(origin))for(const cmd of (await inspect()).missing)missed.add(cmd)
 await p.setViewportSize({width,height});await p.mouse.move(2,2)
 await p.goto(origin+'/design/prototype/main-window-material/?variant=now&deep&bar=0&'+query)
 await one.waitFor({timeout:60000});await p.evaluate(()=>document.fonts.ready);await wait(680)
 }
 const shot=async(name,clip,ms=420)=>{
 await wait(ms)
 if(!process.env.SKIP&&(!process.env.ONLY||new RegExp(process.env.ONLY).test(name)))await p.screenshot({path:path.join(output,name+'.png'),clip,scale:'device',timeout:15000})
 const d=await inspect();d.missing.forEach(x=>missed.add(x));console.log(name,d.focus,d.active,d.selected.slice(0,2),d.reads)
 }
 const snap=async()=>console.log((await loc('body').ariaSnapshot()).slice(-2200))
 const fault=(cmd,ms=0,code=null)=>p.evaluate(a=>window.audit.next(...a),[cmd,ms,code])
 const ctx={phase,p,loc,txt,role,btn,key,wait,check,one,two,inspect,report,goto,shot,snap,fault}
 const journey=process.argv.slice(3)
 for(const name of journey.length?journey:(phase==='before'?['p2']:['p2','pair','bulk'])){
 if(!['limits','review','pair','bulk','safety','p2'].includes(name))throw Error('invalid journey')
 if(name==='p2'||name==='safety')await require('./'+name+'.cjs')(ctx)
 else if(name==='limits')await require('../folder-limits/limits.cjs')(ctx)
 else if(name==='review')await require('../folder-review/review.cjs')({...ctx,phase:'after',shot:async(_n,_c,ms=420)=>wait(ms)})
 else await require('../folder-result/'+name+'.cjs')({...ctx,phase:'after'})
 await report()
 }
 if(diagnostics.length||missed.size)throw Error('unexpected console or IPC')
 }catch(e){if(p)console.error((await p.locator('body').ariaSnapshot().catch(()=>'' )).slice(-2100));throw e}
 finally{
 console.log('console',counts,'diagnostics',JSON.stringify(diagnostics),'missing',Array.from(missed))
 try{await browser?.close()}finally{await server?.close()}
 fs.rmSync(temp,{recursive:true,force:true})
 const alive=exec('ps',['-eo','args'],{encoding:'utf8'}).split('\n').some(x=>x.includes('--user-data-dir='+temp))
 console.log('cleanup',{listener:listen(),browserAlive:alive,profile:fs.existsSync(temp)})
 if(alive||listen()||fs.existsSync(temp))throw Error('cleanup failed')
 }
}
run().catch(e=>{console.error(e);process.exitCode=1})
