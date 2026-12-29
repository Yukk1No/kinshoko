// Additional mock replies for the existing real screenshot history and trash views.
// Only data and IPC interception. No React, CSS or DOM overlays.
import { emit } from '__VITE_EVENTS__'
const captures = pages.map((page,i)=>({
  id: page.imageId, width: 900, height: 900, createdAt: Date.UTC(2026,0,8,11,40-i),
  pinned: false, collected: [], collectionState: 'uncollected'
}))
let deleted=[]
const changed = () => emit("state-changed", { topics: ["capture-history"] })
Object.assign(replies,{
  capture_history:()=>captures.filter(e=>!deleted.includes(e.id)),
  async delete_captures({ids}){
    deleted=ids
    window.calls.push({name:'delete_captures',ids})
    await changed()
    return {removedIds:ids,count:ids.length,token:"sample-only",expiresAtMs:Date.now()+8000}
  },
  async undo_delete_captures({token}){
    if(token !== 'sample-only')throw new Error('Unexpected mock receipt')
    const restoredIds=deleted
    deleted=[]
    window.calls.push({name:'undo_delete_captures',restoredIds})
    await changed()
    return {restoredIds,clippedIds:[]}
  },
  forget_capture_undo:()=>null,
})
const browse=replies.workspace_browse
replies.workspace_browse=args=>{
  const result=browse(args)
  window.lastScope=args.query.scope
  if(args.query.scope?.kind!=='trash')return result
  const cards=result.cards.slice(0,12).map(c=>({...c,sources:c.sources.map(s=>({...s,deleted:true}))}))
  return {...result,cards,total:cards.length,images:cards.length}
}
window.commandLog=[]
for(const cmd of Object.keys(replies)){
  const fn=replies[cmd]
  replies[cmd]=args=>{
    window.commandLog.push(cmd)
    return fn(args)
  }
}
