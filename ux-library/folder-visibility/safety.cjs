// Compare the same UI under the pre-PR commit and the PR head. No app code or CSS injection.
module.exports=async({phase,p,loc,txt,role,btn,key,one,two,inspect,check,goto,shot,wait})=>{
 const initial=phase==="before",title=loc(".k-toast[data-tone=success] .k-toast-title")
 const label=initial?"已加入「潮汐」":"已加入「工作参考 / 河岸 / 潮汐」"
 const state=async()=>p.evaluate(()=>({...audit.state(),reads:audit.calls.filter(c=>c.cmd==="workspace_browse").map(c=>[c.args.safeMode,c.args.query.scope.libraryId||"all"]),events:audit.calls.filter(c=>["workspace_move_to_folder","workspace_undo_move_to_folder","set_safe_mode"].includes(c.cmd)).map(c=>[c.cmd,c.args.libraryId,c.args.safeMode,c.args.on,c.args.folderId,c.args.moves?.[0]?.before?.[0]?.folderId])}))
 const safe=()=>btn("安全模式：关闭").click()
 const change=async mode=>{
  if(mode==="safe")await safe()
  else await txt("私人收藏").first().click()
  await p.mouse.move(1,1)
  await one.waitFor({state:"detached"})
  if(mode==="safe"){
    await two.waitFor()
    await btn("安全模式：开启").waitFor()
  }else await loc('[data-id^="p6-"]').first().waitFor()
  await wait(560)
 }
 const frame=async(file,expected)=>{
  await shot(file,undefined,280)
  const data=await state()
  data.target=await one.count()
  data.visibleLibrary=await txt("工作参考").first().isVisible()
  data.visibleParent=await txt("河岸").first().isVisible()
  data.notice=await title.allInnerTexts()
  console.log("FRAME",file,JSON.stringify(data))
  check("expected notice state",expected?data.notice.length===1&&data.notice[0]===label:data.notice.length===0)
  check("the original library header remains",data.visibleLibrary)
 }
 for(const [mode,held,file] of [["safe",false,"51-safe"],["other",false,"53-other"],["safe",true,"55-safe-late"],["other",true,"57-other-late"]]){
  if(process.env.CASE&&process.env.CASE!==file)continue
  await goto(1280,800,"safety"+(mode==="safe"?"&theme=dark":"")+(held?"&hold":""))
  await btn("安全模式：关闭").waitFor()
  await txt("工作参考").first().click()
  await txt("河岸").first().waitFor();await wait(500)
  await one.click({button:"right",position:{x:2,y:72}})
  await txt("加入文件夹…").click()
  const combo=role("combobox","查找文件夹")
  await combo.fill("河岸 / 潮汐");await key("Enter");await p.mouse.move(3,4)
  await p.waitForFunction(()=>audit.state().committed)
  if(!held){
    await title.waitFor();await wait(520)
    if(mode==="safe")await frame("50-success",true)
  }
  await change(mode)
  if(held){
    check("already committed, receipt still held",!(await state()).sent)
    if(mode==="safe")await frame("54-safe-wait",false)
    if(mode==="other"&&!initial)await frame("56-other-wait",false)
    await p.evaluate(()=>audit.deliver());await wait(760)
  }
  await frame(file,true)
  const current=await state()
  check("selection no longer on wall",!await one.count()&&current.isSafe===(mode==="safe"))
  if(mode==="safe"&&!held){
    await btn("撤销").click();await wait(740)
    console.log("SAFE UNDO",JSON.stringify(await state()),await loc(".k-toast-title").allInnerTexts())
    const undo=await state()
    check("current safe mode and original target on blocked undo",undo.committed&&undo.events.at(-1)[1]==="L1"&&undo.events.at(-1)[2]===true&&undo.events.at(-1)[5]==="tide"&&await loc(".k-toast-title").filter({hasText:"没有整理完：图库中没有这张参考图"}).isVisible())
    if(!initial)await shot("52-safe-undo",undefined,250)
  }
  if(mode==="other"){
    await btn("撤销").click();await wait(660)
    const remaining=await state()
    console.log("SCOPE UNDO",JSON.stringify(remaining))
    check("switched scope undo belongs to original library",!remaining.committed&&remaining.events.at(-1)[1]==="L1"&&remaining.events.at(-1)[5]==="tide")
  }
 }
}
