// Same interaction and same records on both revisions. Only the expected result changes.
module.exports=async({phase,p,loc,txt,role,btn,key,wait,check,one,two,inspect,report,goto,shot,fault})=>{
 const old=phase==="before"
 const front=loc(".k-toast[data-front]"),older=loc(".k-toast:not([data-front])")
 const title=front.locator(".k-toast-title")
 const undo=btn("撤销"),combo=role("combobox","查找文件夹")
 const menu=txt("加入文件夹…")
 const six=loc('[data-id^="p6-"]').first()
 const labels=async()=>loc(".k-toast-title").allInnerTexts()
 const addMenu=async(card,term,nav)=>{
   await card.click({button:"right"});await menu.click()
   await combo.fill(term)
   if(nav){
     const before=(await inspect()).writes.length
     await key("Enter")
     check("ambiguous Enter ignored",await combo.isVisible()&&(await inspect()).writes.length===before)
     await key(nav)
   }
   await key("Enter");await p.mouse.move(3,4)
   await title.waitFor();await wait(320)
 }
 const frame=async(name,count=1)=>{
   if(count===2){await older.locator(".k-toast-action").waitFor();await front.hover()}
   await shot(name,undefined,560)
   const text=await labels()
   console.log("labels",name,text)
   const fits=await loc(".k-toast").evaluateAll(nodes=>nodes.every(e=>{
     const label=e.querySelector(".k-toast-title"),a=e.getBoundingClientRect(),b=label.getBoundingClientRect()
     return label.scrollWidth<=label.clientWidth+1&&b.top>=a.top-1&&b.bottom<=a.bottom+1&&a.top>=0&&a.bottom<=innerHeight
   }))
   check("visible labels, count and fit",text.length===count&&fits)
   return text
 }
 const dropOlder=async()=>{
   await older.locator(".k-toast-action").click();await wait(650)
   const state=await report()
   check("only one notice remains",await undo.count()===1)
   return state
 }
 const restore=async original=>{
   await undo.click();await wait(690)
   const state=await inspect()
   check("memberships restored",JSON.stringify(state.members)===JSON.stringify(original.members))
   return state
 }
 // Group A. A library has the same visible name as the parent of the other target.
 await goto(1280,800,"hierarchy&inspector=1")
 await one.click();await two.click({modifiers:["Control"]})
 const initial=await inspect()
 await btn("加入文件夹").click();await combo.fill("逆光");await key("Enter")
 check("Enter alone does not add",!(await inspect()).writes.length)
 await key("Home");await key("Enter");await title.waitFor()
 check("focus on add button",await btn("加入文件夹").evaluate(e=>document.activeElement===e))
 await key("Enter");await combo.fill("逆光");await key("End");await key("Enter")
 const stack=await frame("20-hierarchy",2)
 check("two hierarchy labels",old?stack.every(t=>t==="已加入「工作参考 / 逆光」"):stack.includes("已加入「工作参考 / 逆光」")&&stack.includes("已加入「工作参考 / 工作参考 / 逆光」"))
 if(!old)check("earlier title describes top",await older.locator(".k-toast-title").innerText()==="已加入「工作参考 / 逆光」")
 const adds=await inspect()
 check("two actual destinations",adds.writes.map(w=>w.args.folderId).join(",")==="top,child"&&adds.writes.every(w=>w.args.libraryId==="L1"&&w.args.from===null&&w.args.targets.length===2))
 const remaining=await dropOlder()
 check("undo top only",remaining.members.every(([id,m])=>m.includes("child")&&!m.includes("top"))&&remaining.writes.at(-1).args.moves.every(m=>m.before[0].folderId==="top"))
 const done=await restore(initial)
 check("undo child only",done.writes.at(-1).args.moves.every(m=>m.before[0].folderId==="child"))

 await goto(640,480,"hierarchy&theme=dark&inspector=1")
 const single=await inspect()
 await addMenu(one,"逆光","Home");await addMenu(one,"逆光","End")
 const narrow=await frame("21-hierarchy-night",2)
 check("same names on both entry points",JSON.stringify(narrow)===JSON.stringify(stack))
 await dropOlder();await restore(single)

 // Group B. Library names, folder IDs and leaf names coincide. Roots are synthetic canaries.
 for(const same of [false,true]){
   await goto(1280,800,same?"privacy=equal&theme=dark":"privacy=split")
   const start=await inspect()
   await addMenu(one,"余晖");await addMenu(six,"余晖")
   const notices=await frame(same?"23-same-path":"22-private",2)
   if(old)check("pre-fix canaries in both titles",["DEMO-A","DEMO-B"].every(m=>notices.some(x=>x.includes(m))))
   else{
     check("no root or hidden marker",notices.every(x=>! /DEMO|mock|roots|book|L[12]|light/.test(x)))
     check("only true names",["街景晚霞",same?"街景晚霞":"树林暮色"].every(n=>notices.includes("已加入「工作参考 / "+n+" / 余晖」")))
     check("truthful equality",new Set(notices).size===(same?1:2))
   }
   const writes=(await inspect()).writes.map(w=>w.args)
   check("same ID goes to the appropriate library",writes.map(w=>w.libraryId).join(",")==="L1,L2"&&writes.every(w=>w.folderId==="light"&&w.libraryId===w.targets[0].libraryId))
   const left=await dropOlder()
   check("undo L1 only",left.writes.at(-1).args.libraryId==="L1"&&!left.members[0][1].includes("light")&&await p.evaluate(()=>Object.entries(audit.members()).find(([k])=>k.startsWith("p6-"))[1].includes("light")))
   const end=await restore(start)
   check("undo L2 only",end.writes.at(-1).args.libraryId==="L2"&&await p.evaluate(()=>Object.entries(audit.members()).find(([k])=>k.startsWith("p6-"))[1].length===0))
 }

 // The same narrow-wall long paths as in the original experiment.
 await goto(640,480,"extended&theme=dark&inspector=1")
 const saved=await inspect()
 for(const [query,id,visible,name] of [
  ["东岸 / 清晨薄雾 / 微光","east-glow","东岸 / 清晨薄雾 / 微光","05-deep"],
  ["（暖色） / 倒影","warm","海岸线与远处的城市灯光（暖色） / 倒影","06-long"],
  ["天空与云 / 蓝调时刻","blue","蓝调时刻","07-near"]
 ]){
  await addMenu(one,query)
  const result=await frame(name)
  check("label and target "+id,result[0]==="已加入「"+visible+"」"&&(await inspect()).writes.at(-1).args.folderId===id)
  await restore(saved)
 }
 await fault("workspace_move_to_folder",300,"libraryReadOnly")
 await addMenu(one,"（暖色） / 倒影")
 const error=loc(".k-toast[data-tone=error]")
 await error.waitFor()
 if(!old)await shot("12-write-failed")
 check("failed action has no undo and preserves selection",!await undo.count()&&(await inspect()).selected.length===1)
 await error.locator(".k-toast-close").click();await wait(450)
 await addMenu(one,"（暖色） / 倒影")
 if(!old)await shot("13-retry")
 check("retry and focus",await title.innerText()==="已加入「海岸线与远处的城市灯光（暖色） / 倒影」"&&await one.evaluate(e=>document.activeElement===e))
 await restore(saved)
 if(old)return

 await addMenu(one,"夜行 / 橱窗","End")
 await addMenu(one,"夜行 / 橱窗","Home")
 const equal=await frame("19-identical-both",2)
 check("same parent, same name",equal.every(t=>t==="已加入「夜行 / 橱窗」"))
 const partial=await dropOlder()
 check("only the chosen sibling undone",partial.members[0][1].join(",")==="cn,even,z-branch"&&partial.writes.at(-1).args.moves[0].before[0].folderId==="a-branch")
 await restore(saved)

 await goto(900,520,"twins")
 const twins=await inspect()
 await addMenu(one,"树林 / 逆光")
 const twin=await frame("08-twins")
 check("no synthetic location",twin[0]==="已加入「工作参考 / 树林 / 逆光」")
 await restore(twins)

 await goto(900,520,"theme=dark")
 await fault("workspace_sidebar",350,"staleLibrary")
 await one.click({button:"right"});await menu.click()
 await error.waitFor();await shot("11-read-failed")
 check("no action on read failure",!await combo.count()&&!(await inspect()).writes.length)
 await error.locator(".k-toast-close").click();await wait(420)
 await one.click({button:"right"});await menu.click()
 await combo.fill("逆光");await key("Escape")
 check("Esc restores card focus",await one.evaluate(e=>document.activeElement===e))

 await goto(640,480,"privacy=long&theme=dark&inspector=1")
 const long=await inspect()
 await addMenu(one,"余晖")
 const longLabels=await frame("24-long-library")
 check("same library name and long parent",longLabels[0]==="已加入「工作参考 / 海岸线与远处的城市灯光（暖色） / 余晖」")
 await restore(long)

 await goto(640,480,"privacy=split&lang=en&inspector=1")
 const english=await inspect()
 await one.click({button:"right"});await txt("Add to folder…").click()
 await role("combobox","Find a folder").fill("余晖")
 await key("Enter");await title.waitFor()
 const inEnglish=await frame("25-english")
 check("English only uses visible names",inEnglish[0]==="Added to “工作参考 / 街景晚霞 / 余晖”")
 await btn("Undo").click();await wait(690)
 check("English undo restores memberships",JSON.stringify((await inspect()).members)===JSON.stringify(english.members))
}
