// Synthetic extensions. All names below are test data.
if(params.has("limits")){
 const fog="清晨薄雾"+"早春海港与雾中的灯塔色调研究".repeat(8)+"外景写生"
 const glow="水面微光"+"雨后云层与远处城市灯光氛围参考".repeat(8)+"分镜终稿"
 const extra=[
  folder("both","写生 / 四季",0),
  folder("drawing","写生",0,[folder("nested","四季",0)]),
  folder("indoor","室内",0,[folder("another","四季",0)]),
  folder("west-l","西岸",0,[folder("fog-w",fog,0,[folder("glow-w",glow,0)])]),
  folder("east-l","东岸",0,[folder("fog-e",fog,0,[folder("glow-e",glow,0)])])
 ]
 dirs.push(...extra)
 for(const node of flat(extra)){all.push(node);index.set(node.id,node)}
}
if(params.has("lag")){
 libraries[1].name="私人收藏"
 for(const c of sample)if(c.libraryId==="L2")c.sources[0].libraryName=libraries[1].name
 // Before the directory arrives, the known names are already in workspace_status.
 const gate=Promise.withResolvers()
 const complete=replies.workspace_directories
 window.audit.deliver=()=>gate.resolve()
 replies.workspace_directories=async args=>{
   calls.push({cmd:"directoryAttempt",args})
   if(params.get("lag")==="expired")throw {code:"cursorExpired"}
   await gate.promise
   return complete(args)
 }
}
if(params.has("partial")){
 let batch=0
 const submit=replies.workspace_move_to_folder
 replies.workspace_move_to_folder=async args=>{
   if(++batch===2)window.audit.next("workspace_move_to_folder",150,"libraryReadOnly")
   return submit(args)
 }
}
