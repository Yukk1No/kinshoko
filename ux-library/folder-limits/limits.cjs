module.exports=async({phase,p,loc,txt,role,btn,key,wait,check,one,two,inspect,report,goto,shot})=>{
 const old=phase==="before"
 const front=loc(".k-toast[data-front]"),success=loc('.k-toast[data-tone="success"]')
 const error=loc('.k-toast[data-tone="error"]'),undo=btn("撤销")
 const combo=role("combobox","查找文件夹")
 const six=loc('[data-id^="p6-"]').first()
 const writes=async()=> (await inspect()).writes
 const count=async()=>p.evaluate(()=>Object.fromEntries(["workspace_sidebar","directoryAttempt","workspace_status","registered_libraries"].map(cmd=>[cmd,audit.calls.filter(c=>c.cmd===cmd).length])))
 const add=async(card,term,nav,multi=false)=>{
   const before=(await writes()).length
   if(!multi){
     await card.click({button:"right",position:{x:2,y:70}})
     await txt("加入文件夹…").click()
   }else{
     const button=btn("加入文件夹")
     if(await button.evaluate(e=>document.activeElement===e))await key("Enter")
     else await button.click()
   }
   await combo.fill(term)
   if(nav){
     await key("Enter")
     check("ambiguous Enter did not submit",await combo.isVisible()&&(await writes()).length===before)
     await key(nav)
   }
   await key("Enter")
   await p.mouse.move(3,4)
   await p.waitForFunction(n=>audit.calls.filter(c=>c.cmd.includes("move_to_folder")).length>n,before)
   await wait(450)
 }
 const expand=async()=>{
   const b=await front.boundingBox()
   await p.mouse.move(b.x+b.width-48,b.y+b.height-24)
   await wait(670)
 }
 const view=async (file,tokens,expected=2)=>{
   await success.nth(expected-1).waitFor({state:"attached"})
   if(expected===2)await expand()
   await shot(file,undefined,280)
   const result=await success.evaluateAll((nodes,tokens)=>nodes.map(e=>{
     const label=e.querySelector(".k-toast-title"),action=e.querySelector(".k-toast-action")
     const text=label.textContent
     const word=tokens.find(t=>text.includes(t))
     const inside=b=>b.left>=0&&b.top>=0&&b.bottom<=innerHeight&&b.right<=innerWidth
     const hit=(b,element)=>inside(b)&&element.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
     const ab=action.getBoundingClientRect(),lb=label.getBoundingClientRect()
     const range=document.createRange()
     const node=label.firstChild
     const i=word?text.indexOf(word):0
     range.setStart(node,i);range.setEnd(node,i+(word?.length||1))
     const tb=range.getBoundingClientRect()
     return {text,word,top:Math.round(lb.top),tokenY:Math.round(tb.y),buttonY:Math.round(ab.y),labelVisible:inside(lb)&&!!word&&hit(tb,label),undoVisible:hit(ab,action)}
   }),tokens)
   console.log(file,result.map(x=>({...x,text:x.text.length<90?x.text:x.text.slice(0,20)+"…("+x.text.length+")"})),await count())
   check("all notices present",result.length===expected)
   return result
 }
 const verifyUndo=async (original,first,second,diffLibraries=false)=>{
   const older=loc('.k-toast[data-tone="success"]:not([data-front])')
   await older.locator(".k-toast-action").click();await wait(700)
   const remain=await inspect(),firstUndo=remain.writes.at(-1)
   check("older action undone alone",firstUndo.cmd==="workspace_undo_move_to_folder"&&firstUndo.args.libraryId==="L1"&&firstUndo.args.moves.every(x=>x.before[0].folderId===first)&&!remain.members[0][1].includes(first))
   check("newer action intact",diffLibraries?await p.evaluate(()=>Object.entries(audit.members()).find(([k])=>k.startsWith('p6-'))[1].includes('light')):remain.members[0][1].includes(second))
   if(!old&&first==='glow-w')await shot('37-after-undo',undefined,390)
   await undo.click();await wait(720)
   const end=await inspect(),last=end.writes.at(-1)
   check("second undo restores",last.cmd==="workspace_undo_move_to_folder"&&last.args.libraryId===(diffLibraries?"L2":"L1")&&last.args.moves.every(x=>x.before[0].folderId===second)&&JSON.stringify(original.members)===JSON.stringify(end.members))
   if(diffLibraries)check("restored second library",await p.evaluate(()=>!Object.entries(audit.members()).find(([k])=>k.startsWith('p6-'))[1].length))
 }
 if(!process.env.CASE||process.env.CASE==="long"){
   await goto(640,480,"limits&theme=dark&inspector=1")
   const start=await inspect()
   await add(one,"水面微光","Home")
   const single=await view("30-long-single",["西岸"],1)
   await add(one,"水面微光","End")
   const result=await view("31-long-both",["东岸","西岸"])
   check("both real targets",(await writes()).map(c=>c.args.folderId).join(",")==="glow-w,glow-e")
   if(old)check("out of window reproduced",result.some(x=>!x.labelVisible))
   else{
     check("both differences and actions visible",[...single,...result].every(x=>x.labelVisible&&x.undoVisible))
     check("recognizable true names",result.every(x=>x.text.includes("微光")&&x.text.includes("终稿"))&&new Set(result.map(x=>x.word)).size===2)
   }
   if(result.every(x=>x.undoVisible))await verifyUndo(start,"glow-w","glow-e")
 }
 if(!process.env.CASE||process.env.CASE==="slash"){
   await goto(640,480,"limits&inspector=1")
   const start=await inspect()
   await add(one,"写生 / 四季","Home")
   await add(one,"写生 / 四季","End")
   const names=await view("32-slash",["写生"])
   check("literal and path selected",(await writes()).map(c=>c.args.folderId).join(",")==="both,nested")
   check("names preserved",names.some(x=>x.text==="已加入「写生 / 四季」")&&names.every(x=>x.text.includes("写生")&&x.text.includes("四季")&&x.undoVisible))
   check("structural distinction",new Set(names.map(x=>x.text)).size===(old?1:2))
   await verifyUndo(start,"both","nested")
 }
 if(!old&&(!process.env.CASE||process.env.CASE==="combined")){
   await goto(640,480,"limits&lag=delay&inspector=1&theme=dark")
   const start=await inspect()
   await add(one,"写生 / 四季","Home")
   await add(one,"写生 / 四季","End")
   const names=await view("38-slash-lag",["写生"])
   check("both paths with a library name",["工作参考 / 写生 / 四季","工作参考 › 写生 › 四季"].every(n=>names.some(x=>x.text==="已加入「"+n+"」"&&x.undoVisible&&x.labelVisible)))
   await verifyUndo(start,"both","nested")
   await p.evaluate(()=>audit.deliver())
 }
 for(const lag of ["delay","expired"]){
   if(process.env.CASE&&process.env.CASE!==lag)continue
   const multi=lag==="expired"
   await goto(1280,800,"privacy=equal&lag="+lag+(multi?"&theme=dark":""))
   if(multi){
     await wait(480)
     if(await error.count()){ await error.first().locator(".k-toast-close").click();await wait(420) }
     await one.click();await two.click({modifiers:["Control"]});await wait(400)
   }
   const start=await inspect()
   console.log("before selections",lag,await count())
   await add(one,"余晖",null,multi)
   await add(six,"余晖")
   const destinations=await view(multi?"34-expired":"33-delayed",["工作参考","私人收藏","余晖"])
   const w=await writes()
   check("same folder ID across real library targets",w.map(c=>c.args.libraryId).join(",")==="L1,L2"&&w.every(c=>c.args.folderId==="light")&&w[0].args.targets.length===(multi?2:1))
   check("known names, no roots",old?destinations.every(x=>x.text==="已加入「余晖」"):["工作参考","私人收藏"].every(n=>destinations.some(x=>x.text==="已加入「"+n+" / 余晖」"&&x.undoVisible&&x.labelVisible)))
   await verifyUndo(start,"light","light",true)
   if(!multi)await p.evaluate(()=>audit.deliver())
 }
 if(old&&(!process.env.CASE||process.env.CASE==="partial")){
   await goto(1280,800,"bulk&partial&theme=dark")
   await txt("工作参考").first().click();await wait(520)
   await txt("天空与云").first().click();await wait(650)
   await one.click()
   const start=await inspect()
   await key("Control+a");await btn("移到文件夹").click()
   await combo.fill("树林 / 逆光");await key("Enter");await p.mouse.move(2,2)
   await error.waitFor({state:"attached"});await undo.waitFor()
   await shot("35-partial-folded",undefined,720)
   await expand();await shot("36-partial-expanded")
   const state=await inspect()
   check("failed second batch, first receipt still present",state.writes.length===2&&state.writes.every(c=>c.args.targets.length===512))
   console.log("baseline notices",await loc(".k-toast-title").allInnerTexts())
   await undo.click();await wait(680)
   const restored=await inspect()
   check("first batch alone returned",restored.writes.at(-1).args.moves.length===512&&JSON.stringify(restored.members)===JSON.stringify(start.members))
 }
}
