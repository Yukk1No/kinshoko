import {launch,start,wait,visible} from './browser.mjs'
import {call,moveOff,put,choose,verifyUndo,out} from './cases.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const b=await launch()
try{
 for(const label of process.argv.slice(2)){
  const [key,scene]=label.split(':')
  const p=await start(b,key,scene,'light',640,scene==='capture'?'&reject':'')
  try{
   if(scene==='capture')await choose(p)
   else await put(p,scene)
   await moveOff(p)
   const button=p.locator(visible+' .k-toast-action').first()
   await button.hover()
   await wait(p)
   const {x,y,width,height}=await button.boundingBox()
   const point=[Math.floor(x+width/2),Math.floor(y+height/2)]
   await p.mouse.dblclick(...point,{delay:35})
   await wait(p,900)
   const requests=await call(p,scene==='capture'?'collect_captures':'workspace_undo_move_to_folder')
   const hits=await p.evaluate(()=>hits.slice(-2))
   const record={key,scene,point,hits,count:requests.length,identical:requests.every(r=>JSON.stringify(r)===JSON.stringify(requests[0])),issues:p.issues}
   console.log(JSON.stringify(record))
   assert.deepEqual(p.issues,[])
   writeFileSync(out+'/replay-'+key+'-'+scene+'.json',JSON.stringify(record,null,2)+'\n')
   assert.equal(requests.length,scene==='capture'?2:1)
  }catch(e){console.error(label,e.message.slice(0,220));process.exitCode=1}finally{await p.close()}
 }
}finally{await b.close()}
