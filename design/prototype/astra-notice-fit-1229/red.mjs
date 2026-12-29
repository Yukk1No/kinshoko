// Exit nonzero when either interaction fails. No DOM events are synthesized.
import {launch,start,layout,wait} from './browser.mjs'
import {put,measure,center,call,moveOff,press} from './cases.mjs'
import assert from 'node:assert/strict'
const suffix=process.argv[2]||''
const b=await launch()
try{
 const p=await start(b,'welcome'+suffix,'welcome')
 await p.locator('#welcome-open').click();await moveOff(p)
 const arrow=p.locator('.welcome-choice-chev').last()
 const arrowHit=await center(p,arrow)
 await wait(p)
 const pick=(await call(p,'pick_share_package_path')).length
 console.log({arrowHit,pick,forms:await p.locator('input:visible').count(),issues:p.issues})
 assert.deepEqual(p.issues,[])
 await p.close()
 const f=await start(b,'folder'+suffix,'frozen')
 await put(f,'frozen');await moveOff(f)
 const rest=await measure(f)
 await press(f,'F6');await wait(f)
 console.log({rest,focused:await measure(f),issues:f.issues})
 assert.deepEqual(f.issues,[])
 assert.deepEqual([pick,rest[1].opacity,rest[1].top],[1,1,true])
}finally{await b.close()}
