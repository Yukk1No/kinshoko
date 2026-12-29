// Synthetic folder names. The same two legal leaves under both parents.
if(params.has("collision")){
 const long=n=>"HEAD"+n.repeat(20)+"TAIL"
 const rows=["A","B"].map(name=>folder("branch"+name,name,0,["one","two"].map(n=>folder(name+n,long(n),0))))
 dirs.unshift(...rows)
 for(const x of flat(rows)){all.push(x);index.set(x.id,x)}
}
// The first synthetic landscape is the only card in the restricted rating range.
// Match workspace/directories.rs by retaining all names and counting only visible cards.
if(params.has("safety")){
 const extra=[
  folder("river","河岸",0,[folder("tide","潮汐",0)]),
  folder("ridge","远山",0,[folder("tide2","潮汐",0)])
 ]
 dirs.unshift(...extra)
 for(const x of flat(extra)){all.push(x);index.set(x.id,x)}
 // @tauri-apps/api event.js sends eventId, but mocks.js removes by id.
 // Supply the alias in the event mock only, so unregistered callbacks do not fire.
 const installOriginal=installBackend
 installBackend=function(){
   installOriginal()
   const mock=window.__TAURI_INTERNALS__
   const invoke=mock.invoke
   mock.invoke=(cmd,args,options)=>invoke(cmd,cmd==="plugin:event|unlisten"?{...args,id:args.eventId}:args,options)
 }
 let isSafe=false
 sample[0].adult=true
 const src=sample[0].id
 const old={...replies}
 const visible=(safe,c)=>!(safe&&c.id===src)
 const scopeStatus=safe=>({...snapshot(),revision:"demo-"+Number(safe)+"-"+rev})
 const view=(id,safe)=>{
  const cards=sample.filter(c=>c.libraryId===id&&visible(safe,c))
  const desc={}
  const countFor=ids=>cards.filter(c=>ids.some(fid=>mem.get(c.id).has(fid))).length
  const tree=nodes=>nodes.map(x=>{
   desc[x.id]=countFor(descendants(x.id))
   return {...x,count:countFor([x.id]),children:tree(x.children)}
  })
  const folders=id==="L1"?tree(dirs):[folder("harbor","港口",0,[folder("port","潮汐",0)])]
  if(id==="L2")Object.assign(desc,{harbor:0,port:0})
  return {sidebar:{all:cards.length,trash:0,folders},descendants:desc,unassigned:cards.filter(c=>!mem.get(c.id).size).length}
 }
 const replace=(cmd,fn)=>replies[cmd]=async args=>{
   calls.push({cmd,args})
   return structuredClone(await fn(args))
 }
 replace("safe_mode",()=>isSafe)
 replace("set_safe_mode",({on})=>{isSafe=on;return on})
 replace("workspace_status",({safeMode})=>scopeStatus(safeMode))
 replace("workspace_directories",({safeMode})=>({status:scopeStatus(safeMode),registrationOrder:["L1","L2"],providers:registrations.map(registration=>({registration,...view(registration.library.id,safeMode)}))}))
 replace("workspace_sidebar",({libraryId,safeMode})=>view(libraryId,safeMode).sidebar)
 replace("workspace_browse",({query,safeMode})=>{
   const list=files(query.scope).filter(c=>visible(safeMode,c))
   return {cards:list.slice(0,query.limit),nextCursor:null,total:list.length,status:scopeStatus(safeMode)}
 })
 replace("workspace_card",({imageId,safeMode})=>{
   const card=sample.find(c=>c.id===imageId)
   if(!visible(safeMode,card))throw {code:"unknownImage"}
   return card
 })
 replace("image",({imageId})=>{
   if(isSafe&&imageId===src)throw {code:"unknownImage"}
   const detail=one(imageId)
   if(imageId===src)detail.rating={imageId,suggested:"questionable",manual:null,effective:"questionable"}
   return detail
 })
 replace("workspace_top_tags",({limit,safeMode})=>tally(sample.filter(c=>visible(safeMode,c)).map(c=>c.id)).filter(t=>t.tag.namespace==="general").slice(0,limit))
 const gate=Promise.withResolvers()
 window.audit.deliver=()=>gate.resolve()
 window.audit.state=()=>({isSafe,committed:mem.get(src).has("tide"),sent:!!window.audit.returned})
 replies.workspace_move_to_folder=async args=>{
   if(isSafe||args.safeMode||args.folderId!=="tide"||args.targets[0].imageId!==src)throw Error("unexpected write")
   const receipt=await old.workspace_move_to_folder(args)
   // A committed write is observable before the original invocation settles.
   void emit("workspace-changed",scopeStatus(isSafe))
   if(params.has("hold"))await gate.promise
   window.audit.returned=true
   return receipt
 }
 replies.workspace_undo_move_to_folder=async args=>{
   if(isSafe&&args.targets.some(t=>t.imageId===src)){
     calls.push({cmd:"workspace_undo_move_to_folder",args})
     throw {code:args.safeMode?"unknownImage":"lensChanged"}
   }
   return old.workspace_undo_move_to_folder(args)
 }
}
