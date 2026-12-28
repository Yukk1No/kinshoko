// Vite appends this only to the prototype backend. No production files are replaced.
const sample = cards.slice(0,24).map((c,i)=>{
 const l=libraries[i%7===5?1:0]
 return {...c,libraryId:l.id,sources:[{...c.sources[0],libraryId:l.id,libraryName:l.name}]}
})
const dirs=[
 folder("sky","天空与云",0,[folder("even","傍晚",0),folder("blue","蓝调时刻",0)]),
 folder("city","街景",0,[folder("ca","逆光",0),folder("cn","夜景",0)]),
 folder("woods","树林",0,[folder("wa","逆光",0),folder("wn","夜景",0)]),
 folder("full","四季场景参考与外景写生练习用素材合集（第二季度修订版）",0,[
    folder("ft","海岸线与远处的城市灯光 · 暖色",0),folder("fs","海岸线与远处的城市灯光 · 冷色",0)]),
 folder("blank","待整理",0)]
const flat=l=>l.flatMap(x=>[x,...flat(x.children)])
const all=flat(dirs),index=new Map(all.map(f=>[f.id,f]))
const descendants=id=>flat([index.get(id)]).map(f=>f.id)
const mem=new Map(sample.map((c,i)=>[c.id,new Set(c.libraryId==="L2"?[]:
 i===0?["even","cn"]:i===1?["blue"]:i===2?["sky"]:i<16?[i%2?"blue":"even"]:i===16?["ca"]:i===17?["wa"]:i===18?["ft"]:i===20?["fs"]:i===21?["city"]:i===22?["woods"]:[])]))
function count(id,sub=true){const branch=sub?descendants(id):[id];return sample.filter(c=>branch.some(f=>mem.get(c.id).has(f))).length}
function sidebarFor(id){return {all:sample.filter(c=>c.libraryId===id).length,trash:0,folders:id==="L1"?dirs.map(f=>({...f,count:count(f.id,false),children:f.children.map(x=>({...x,count:count(x.id,false)}))})):[]}}
function files(scope){const s=scope.scope;return sample.filter(c=>!scope.libraryId||scope.libraryId===c.libraryId&&(!s||s.kind==="all"||(s.kind==="unassigned"?!mem.get(c.id).size:s.id&&descendants(s.id).some(f=>mem.get(c.id).has(f)))))}
const label=(name,namespace="general")=>({name,id:"t-"+name,namespace,untranslated:false,hasExternal:false})
const tagsFor=id=>{
 const n=parseInt(id.slice(1));return [...(n===2?[]:[label("岚川","artist")]),label("暮色习作","work"),...["风景","天空","云",n%2?"街景":"树林",n%2?"逆光":"远景","光影","剪影","山","夕阳","空气透视","色彩练习","飞鸟","倒影","高反差","构图参考","蓝紫色调","暖光","远山","水面"].map(t=>label(t))]
}
const tally=ids=>{const m=new Map();for(const id of ids)for(const tag of tagsFor(id))m.set(tag.id,{tag,localIds:[tag.id],count:(m.get(tag.id)?.count??0)+1});return [...m.values()].sort((a,b)=>b.count-a.count)}
const when=1797042300000
const one=id=>{const c=sample.find(c=>c.id===id)
 return {id,originalName:parseInt(id.slice(1))===2?"海岸线与远处的城市灯光_冬季色彩分镜试稿_冷色光源_第十一轮修订稿_02.png":"暮色习作_"+id+".png", collectedAt:when,sourceLinks:[],versions:{previous:null,newer:[]},taggingFailure:null,width:c.width,height:c.height,folders:[...mem.get(id)].map(f=>({id:f,name:index.get(f).name})),note:{manual:id===sample[0].id?"留意远山和树梢之间的明度差。":null,sources:[]},deletedAt:null,rating:{imageId:id,suggested:"general",manual:null,effective:"general"}}}
const opts={...settings,wallDensity:240,inspectorOpen:params.get("inspector")==="1"}
let rev=0
const snapshot=()=>({...status,revision:"audit-"+rev})
const membership=()=>Object.fromEntries([...mem.entries()].map(([k,v])=>[k,[...v].sort()]))
const pending={},calls=[]
window.audit={missing:()=>[...missing],members:membership,calls,next:(cmd,ms=0,code=null)=>pending[cmd]={ms,code}}
Object.assign(replies,{
 edit:({libraryId,ids,edits})=>{
  if(libraryId!=='L1'||ids.some(id=>!mem.has(id))||edits.some(e=>!index.has(e.folderId)||e.kind!=='addToFolder'))throw Error('fixture accepts folder adds only')
  for(const id of ids)for(const edit of edits)mem.get(id).add(edit.folderId)
  rev++;void emit('workspace-changed',snapshot());void emit('state-changed',{topics:['workspace','library-list:L1','library-images:L1']})
  return ids.map(one)
 },
 smart_folders:()=>[],smart_folder_counts:()=>[],smart_folder_common_tags:()=>[],desk_reference_groups:()=>({onDesk:null,favorites:[],recent:[],older:[]}),shell_settings:()=>opts,
 change_setting:({change})=>{if(change.kind==="inspectorOpen")opts.inspectorOpen=change.open;return {...opts}},
 workspace_directories:()=>({status:snapshot(),registrationOrder:["L1","L2"],providers:registrations.map(registration=>({registration,sidebar:sidebarFor(registration.library.id),descendants:registration.library.id==="L2"?{}:Object.fromEntries(all.map(f=>[f.id,count(f.id)])),unassigned:sample.filter(c=>registration.library.id===c.libraryId&&!mem.get(c.id).size).length}))}),
 workspace_status:snapshot,workspace_sidebar:({libraryId})=>sidebarFor(libraryId),
 workspace_browse:({query})=>{const shown=files(query.scope);return {cards:shown.slice(0,query.limit),nextCursor:null,total:shown.length,status:snapshot()}},
 workspace_card:({imageId})=>sample.find(c=>c.id===imageId),
 workspace_top_tags:({limit})=>tally(sample.map(c=>c.id)).filter(t=>t.tag.namespace==="general").slice(0,limit),
 workspace_tag_groups:()=>[],
 image:({imageId})=>one(imageId),
 catalog_image_tags:({imageId})=>({image:{imageId,tags:tagsFor(imageId).map((tag,i)=>({tag,origins:i<6?[{kind:"manual"}]:[{kind:"source",source:"model",score:Math.max(.2,1-i*.036)}]})),rejected:[]},identities:tagsFor(imageId).map(tag=>({tag,localTagId:tag.id,catalogId:tag.id}))}),
 selection_overview:({imageIds})=>({tags:tally(imageIds),ratings:[{rating:"general",count:imageIds.length}],folders:all.map(f=>({folderId:f.id,count:imageIds.filter(id=>mem.get(id).has(f.id)).length})).filter(f=>f.count>0).sort((a,b)=>b.count-a.count)}),
 workspace_move_to_folder:({targets,folderId,from,libraryId})=>{
  if(!index.has(folderId)||libraryId!=="L1"||targets.some(t=>t.libraryId!=="L1"||!mem.has(t.imageId)))throw Error('invalid fixture target')
  const changes=[]
  for(const {imageId} of targets){const m=mem.get(imageId);const before=[]
    if(from)for(const id of descendants(from))if(id!==folderId&&m.has(id)){before.push({folderId:id,addedAt:when,decided:true});m.delete(id)}
    if(!m.has(folderId)){m.add(folderId);before.push({folderId,addedAt:null,decided:null})}
    if(before.length)changes.push({imageId,before})
  }
  if(changes.length)rev++;return changes
 },
 workspace_undo_move_to_folder:({moves})=>{for(const {imageId,before} of moves)for(const b of before){const m=mem.get(imageId);if(b.addedAt===null)m.delete(b.folderId);else m.add(b.folderId)}rev++;return null}
})
for(const [cmd,reply] of Object.entries(replies)){
 replies[cmd]=async args=>{
  const inject=pending[cmd];delete pending[cmd];calls.push({cmd,args,inject})
  if(inject?.ms)await new Promise(r=>setTimeout(r,inject.ms))
  if(inject?.code)throw inject.code==='catalogStorage'?{code:inject.code,detail:'simulated'}:{code:inject.code}
  return structuredClone(await reply(args))
 }
}
