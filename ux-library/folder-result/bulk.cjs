// Ctrl+A crosses the production threshold; validate all real batches and their undo.
module.exports=async({p,loc,txt,role,btn,key,wait,check,one,inspect,report,goto,shot})=>{
 for(const moving of [true,false]){
   await goto(1280,800,moving?'bulk':'bulk&theme=dark')
   await txt('工作参考').first().click();await wait(550)
   if(moving){await txt('天空与云').first().click();await wait(620)}
   await one.click()
   const original=await inspect()
   await key('Control+a')
   const put=btn(moving?'移到文件夹':'加入文件夹')
   await put.waitFor({timeout:13000});await wait(520)
   await put.click();await role('combobox','查找文件夹').fill('树林 / 逆光')
   await key('Enter');await p.mouse.move(3,4)
   const undo=btn('撤销')
   await undo.waitFor({timeout:15000})
   await shot(moving?'14-frozen-move':'15-frozen-add',undefined,720)
   const stats=await p.evaluate(()=>audit.calls.filter(c=>c.cmd.startsWith('workspace_selection_')).map(c=>c.cmd.replace('workspace_selection_','')))
   console.log('selection commands',stats)
   const data=await report(),total=moving?1501:1508,changed=moving?total:total-1
   const writes=data.writes.map(c=>c.args)
   const ids=writes.flatMap(a=>a.targets.map(t=>t.imageId))
   check('frozen selection used',stats.includes('freeze')&&stats.includes('action_chunk'))
   check('exact target, source and library',writes.length>0&&writes.every(a=>a.libraryId==='L1'&&a.folderId==='wa'&&a.from===(moving?'sky':null)))
   check('all '+total+' cards once',ids.length===total&&new Set(ids).size===total)
   const title=await loc('.k-toast[data-front] .k-toast-title').innerText()
   check('identified frozen destination '+title,title===(moving?'已移到':'已加入')+'「树林 / 逆光」')
   await undo.click();await wait(830)
   const state=await inspect(),reverse=state.writes.filter(c=>c.cmd==='workspace_undo_move_to_folder').map(c=>c.args)
   check('undo only the '+changed+' changed cards',reverse.length===1&&reverse[0].libraryId==='L1'&&reverse[0].moves.length===changed&&reverse[0].targets.every((target,i)=>target.imageId===reverse[0].moves[i].imageId))
   check('original memberships restored',JSON.stringify(state.members)===JSON.stringify(original.members))
 }
}
