// In-memory extensions to the prior 24-card prototype fixture. No disk access.
if (params.has("hierarchy")) {
  const top=folder("top","逆光",0)
  const parent=folder("parent",libraries[0].name,0,[folder("child","逆光",0)])
  dirs.unshift(top)
  dirs.push(parent)
  for(const f of flat([top,parent])){ all.push(f); index.set(f.id,f) }
}
if (params.has("privacy")) {
  // These strings are synthetic markers, not real paths, names or accounts.
  libraries[0].root="mock/roots/DEMO-A/book"
  libraries[1].root="mock/roots/DEMO-B/book"
  libraries[1].name=libraries[0].name
  for(const c of sample) c.sources[0].libraryName=libraries[0].name
  const equal=params.get("privacy")==="equal"
  const long=params.get("privacy")==="long"
  const firstName=long?"海岸线与远处的城市灯光（暖色）":"街景晚霞"
  const secondName=equal?firstName:long?"海岸线与远处的城市灯光（冷色）":"树林暮色"
  const parent=folder("shared",firstName,0,[folder("light","余晖",0)])
  dirs.push(parent)
  for(const f of flat([parent])){ all.push(f); index.set(f.id,f) }
  const second=sample.find(c=>c.libraryId==="L2")
  const assigned=()=>mem.get(second.id).has("light")
  const secondDir=()=>({all:3,trash:0,folders:[
    folder("shared",secondName,0,[folder("light","余晖",Number(assigned()))]),
    ...Array.from({length:6},(_,n)=>folder("other-"+n,["光源","街角","树影","水面","人物","小景"][n],0))
  ]})
  const before={...replies}
  replies.workspace_sidebar=async args=>{
    const sidebar=await before.workspace_sidebar(args)
    return args.libraryId==="L2"?secondDir():sidebar
  }
  replies.workspace_directories=async args=>{
    const snapshot=await before.workspace_directories(args)
    const total=Number(assigned())
    snapshot.providers[0].descendants.light=count("light")-total
    snapshot.providers[0].descendants.shared=count("shared")-total
    snapshot.providers[0].sidebar.folders.at(-1).children[0].count-=total
    Object.assign(snapshot.providers[1],{sidebar:secondDir(),unassigned:3-total,descendants:{shared:total,light:total}})
    return snapshot
  }
  // Additional L2 add for the visible p6 only. The original fixture already handles undo.
  replies.workspace_move_to_folder=async args=>{
    if(args.libraryId!=="L2") return before.workspace_move_to_folder(args)
    const {folderId,targets,from}=args
    if(folderId!=="light"||from!==null||targets.length!==1||targets[0].libraryId!=="L2"||targets[0].imageId!==second.id) throw Error("unexpected L2 target")
    calls.push({cmd:"workspace_move_to_folder",args})
    if(assigned())return []
    mem.get(second.id).add(folderId)
    rev++
    return [{imageId:second.id,before:[{folderId,addedAt:null,decided:null}]}]
  }
}
