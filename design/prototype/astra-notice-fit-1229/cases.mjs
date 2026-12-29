import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {home} from './build.mjs'
import {start,wait,layout,visible,cards} from './browser.mjs'

export const out=process.env.EVIDENCE || join(home,'evidence')
mkdirSync(out,{recursive:true})
export const call=(p,name)=>p.evaluate(name=>window.calls.filter(c=>c.name===name).map(c=>c.args),name)
export const focus=p=>p.evaluate(()=>document.activeElement.className)
export const moveOff=async p=>{await p.mouse.move(36,20);await wait(p)}
export const press=async(p,...keys)=>{const result=[];for(const k of keys){await p.keyboard.press(k);await wait(p,90);result.push([k,await focus(p)])}return result}
export const btn=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'})
export const collect=p=>p.locator('.k-dock-item[aria-label="收藏"]')
export async function choose(p){
 await btn(p,'截图').click();await wait(p)
 const tiles=p.locator('.capture-tile-open')
 await tiles.first().click({modifiers:['Control']})
 await tiles.nth(1).click()
 await wait(p)
 await collect(p).click()
}
export async function put(p,scene,bar=false){
 const first=p.locator('.card').first()
 if(scene==='folder'){
  await btn(p,'展开工作参考').click()
  await btn(p,/^人物（/).click()
  await wait(p)
 }
 if(scene==='frozen'||bar){
  await first.click()
  if(bar) await p.locator('.card').nth(1).click({modifiers:['Control']})
  else await p.keyboard.press('Control+a')
  await wait(p)
  await p.locator('.k-dock-item[aria-label="'+(bar?'移到文件夹':'加入文件夹')+'"]').click()
 }else{
  await first.click({button:'right'})
  await p.getByRole('menuitem',{name:/移到文件夹/}).click()
 }
 await p.getByTitle('树林 / 逆光',{exact:true}).click()
}
export async function copy(p){
 await p.locator('.card').first().click({button:'right'})
 await p.getByRole('menuitem',{name:/复制图片/}).click()
}
export const measure=async p=>p.locator(visible).evaluateAll(els=>els.map(el=>{
 const r=el.getBoundingClientRect(),content=el.querySelector('.k-toast-content')
 const {x,y,width,height}=r
 return {tone:el.dataset.tone,text:content.innerText.replace(/\n+/g,' '),box:[x,y,width,height].map(Math.round),opacity:+getComputedStyle(content).opacity,clip:content.scrollHeight-content.clientHeight,top:el.contains(document.elementFromPoint(x+width/2,y+height/2))}
}))
export async function center(p,loc){
 const {x,y,width,height}=await loc.boundingBox()
 await p.mouse.click(Math.floor(x+width/2),Math.floor(y+height/2))
 await wait(p,130)
 return p.evaluate(()=>window.hits.at(-1))
}
export async function verifyUndo(p,writes){
 const undo=await call(p,'workspace_undo_move_to_folder')
 assert.equal(undo.length,1)
 const [u]=undo
 assert.deepEqual(u.targets,writes[0].targets)
 assert.equal(u.libraryId,'L1');assert.equal(u.safeMode,true)
 assert.deepEqual(u.moves,u.targets.map(({imageId})=>({imageId,before:writes[0].from?[{folderId:'F1',addedAt:123,decided:true}]:[]})))
 return {libraryId:u.libraryId,safeMode:u.safeMode,count:u.moves.length,first:u.moves[0],last:u.moves.at(-1)}
}
export async function run(browser,key,scene,width,theme){
 const p=await start(browser,key,scene,theme,width)
 const fit=key.endsWith('-fit')
 const id=[scene,key,width,theme].join('-')
 const data={id,version:browser.version(),scale:2,issues:p.issues}
 const shot=async(suffix='')=>p.screenshot({path:join(out,id+suffix+'.png'),scale:'device'})
 try{
  if(scene==='welcome')await p.locator('#welcome-open').click()
  if(scene==='capture')await choose(p)
  if(scene==='folder'||scene==='frozen')await put(p,scene)
  if(scene==='wall')await copy(p)
  await p.locator(visible).first().waitFor()
  await moveOff(p)
  data.rest=await measure(p)
  data.anchor=await p.evaluate(()=>['--k-notice-right','--k-notice-bottom','--k-notice-max','--k-toast-stack'].map(k=>document.documentElement.style.getPropertyValue(k)))
  await shot()
  assert.equal(await p.evaluate(()=>devicePixelRatio),2)
  assert.equal(data.rest[0].clip,0)
  if(scene==='welcome'){
   data.register=await call(p,'register_library')
   assert.deepEqual(data.register,[{root:'SYNTHETIC/Loose'}])
   data.rows=await layout(p,'.welcome-choice,.k-toast-action,.k-toast-close')
   data.rowHit=await center(p,p.locator('.welcome-choice').last())
   data.pickers=(await call(p,'pick_share_package_path')).length
   if(fit||width===1280)assert.equal(data.pickers,1)
   await moveOff(p)
   await p.locator('#welcome-open').click()
   await moveOff(p)
   data.repeat=await measure(p)
   data.keys=await press(p,'F6','Tab','Tab')
   await wait(p)
   data.expanded=await measure(p)
   assert.equal(await focus(p),'k-toast-action')
   if(width===640&&theme==='light')await shot('-repeat')
   await p.keyboard.press('Escape');await wait(p)
   data.afterEsc=[await focus(p),await p.locator(cards).count()]
   assert.equal(data.afterEsc[1],data.repeat.length-1)
   if(data.afterEsc[1])await p.locator('.k-toast-close').first().click()
   await wait(p)
   await p.locator('#welcome-open').click();await moveOff(p)
   await p.locator('.k-toast-action').first().click();await wait(p)
   data.form=await p.locator('input:visible').count()
   assert.ok(data.form);assert.equal((await call(p,'create_library')).length,0)
  }
  if(scene==='capture'){
   data.dock=await layout(p,'.capture-tile-open,.capture-history .k-dock-item,.inspector')
   data.tileHit=await center(p,p.locator('.capture-tile-open').nth(1))
   if(data.tileHit[2].includes('capture-tile-open'))await p.locator('.capture-tile-open').nth(1).click({modifiers:['Control']})
   await moveOff(p)
   data.saveHit=await center(p,collect(p))
   await wait(p)
   const sent=await call(p,'collect_captures')
   data.saves=sent.map(({ids,destination})=>({ids,destination}))
   assert.deepEqual(sent.map(a=>a.ids),[['s1','s2'],['s2']])
   assert.ok(sent.every(a=>a.destination==null));assert.notEqual(sent[0].requestId,sent[1].requestId)
   data.after=await measure(p)
   if(key.startsWith('capture'))assert.deepEqual(data.after.map(t=>t.tone),['success'])
  }
  if(scene==='folder'||scene==='frozen'){
   const writes=await call(p,'workspace_move_to_folder')
   data.writes=writes.map(({targets,...args})=>({...args,n:targets.length,first:targets[0],last:targets.at(-1)}))
   for(const w of writes){assert.equal(w.libraryId,'L1');assert.equal(w.folderId,'F2');assert.equal(w.safeMode,true);assert.equal(w.from,scene==='folder'?'F1':null)}
   assert.deepEqual(writes.map(w=>w.targets.length),scene==='folder'?[1]:[512,2])
   if(scene==='frozen'){
    data.chunks=(await call(p,'workspace_selection_action_chunk')).map(({handle,cursor,limit,safeMode})=>({handle,cursor,limit,safeMode}))
    assert.equal(data.chunks.length,2)
    assert.equal(new Set(writes.flatMap(w=>w.targets.map(t=>t.imageId))).size,514)
    assert.equal(data.rest[1].tone,'error')
    if(fit)assert.equal(data.rest[1].opacity,1)
   }
   if(key.startsWith('folder')||key.startsWith('newer'))assert.match(data.rest[0].text,/树林.*逆光/)
   if(theme==='dark'){
    data.keys=await press(p,'F6','Tab','Tab')
    await wait(p);assert.match(await focus(p),/is-icon/)
    data.expanded=await measure(p)
    if(scene==='frozen'&&width===640)await shot('-focus')
    await p.keyboard.press(width===640?'Enter':'Space')
   }else data.undoHit=await center(p,p.locator('.k-toast-action.is-icon'))
   await wait(p)
   data.undo=await verifyUndo(p,writes)
   data.after=await measure(p)
   if(scene==='frozen'){
    assert.equal(data.after[0].tone,'error')
    await p.locator('.k-toast-close').first().click();await wait(p)
    assert.equal(await p.locator(cards).count(),0)
   }
  }
  if(scene==='wall'){
   data.copy=await call(p,'copy_reference_image')
   assert.deepEqual(data.copy,[{libraryId:'L1',imageId:'p1-900x1200'}])
   assert.equal(data.rest.length,1)
   if(theme==='dark'){
    await p.locator('.k-toast').hover();await wait(p)
    await p.locator('.k-toast-close').click()
   }else await wait(p,5100)
   await wait(p);assert.equal(await p.locator(cards).count(),0)
  }
  assert.deepEqual(p.issues,[])
  data.hits=await p.evaluate(()=>hits.map(([x,y,el,label,trusted])=>[x,y,el,label.replace(/\d\d:\d\d/g,'time'),trusted]))
  writeFileSync(join(out,id+'.json'),JSON.stringify(data,null,2)+'\n')
  console.log('PASS',id)
 }catch(err){
  console.error('FAIL',id,err.message.slice(0,420),p.issues,JSON.stringify(await measure(p)),await focus(p))
  process.exitCode=1
 }finally{await p.close()}
}
