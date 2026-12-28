// Extra samples only. Vite appends this after ../fixture.ts, inside the sample backend.
import { frozenFixture } from "/src/workspace/frozenSelection.fixtures";

if (params.has("extended")) {
  const extra = [
    folder("book","四季场景参考与外景写生练习用素材合集（第二季度修订版）二册",0,[
      folder("west","西岸",0,[folder("w-fog","清晨薄雾",0,[folder("west-glow","微光",0)])]),
      folder("east","东岸",0,[folder("e-fog","清晨薄雾",0,[folder("east-glow","微光",0)])]),
    ]),
    folder("exact","夜行",0,[folder("z-branch","橱窗",0),folder("a-branch","橱窗",0)]),
    folder("open-air","露天",0),folder("hall","展厅",0,[folder("under-hall","露天",0)]),
    folder("test","临摹",0,[folder("echo","蓝调时刻习作",0)]),
    folder("shore-c","海岸线与远处的城市灯光（冷色）",0,[folder("cool","倒影",0)]),
    folder("shore-w","海岸线与远处的城市灯光（暖色）",0,[folder("warm","倒影",0)]),
  ]
  dirs.push(...extra)
  for (const node of flat(extra)) { all.push(node); index.set(node.id,node) }
}
if (params.has("twins")) {
  // Synthetic location hints, same library and folder names, identical folder IDs.
  libraries[0].root="画室"
  libraries[1].root="外景"
  libraries[1].name=libraries[0].name
  const other={all:3,trash:0,folders:[folder("woods","树林",0,[folder("wa","逆光",0)])]}
  const directories=replies.workspace_directories,sidebar=replies.workspace_sidebar
  replies.workspace_directories=async args=>{
    const snapshot=await directories(args)
    snapshot.providers[1].sidebar=structuredClone(other)
    return snapshot
  }
  replies.workspace_sidebar=async args=>{
    const data=await sidebar(args)
    return args.libraryId==='L2'?structuredClone(other):data
  }
}
if (params.has("bulk")){
  // 1,501 in the sky branch puts Ctrl+A on the production frozen-selection path.
  const original=sample[0]
  for(let n=25;n<=1511;n++){
    const id="p"+n+"-900x1200"
    sample.push({...original,id,imageId:id,sources:[{...original.sources[0],imageId:id}]})
    mem.set(id,new Set(["even"]))
  }
  let queryScope={kind:"all"}
  const bulk=frozenFixture(()=>files(queryScope))
  Object.assign(replies,{
    workspace_browse:({query})=>{
      const shown=files(query.scope),offset=Number(query.cursor??0)
      const end=offset+query.limit
      return {cards:shown.slice(offset,end),nextCursor:end<shown.length?String(end):null,total:shown.length,status:snapshot()}
    },
    ...bulk,
    workspace_selection_freeze:args=>{
      queryScope=args.query.scope
      return bulk.workspace_selection_freeze(args)
    }
  })
  for(const cmd of ["workspace_browse",...Object.keys(bulk)]){
    const reply=replies[cmd]
    replies[cmd]=async args=>{
      calls.push({cmd,args})
      return structuredClone(await reply(args))
    }
  }
}
