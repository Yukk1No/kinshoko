// Throwaway prototype. Mock the IPC seam before loading the production entry.
import { installBackend, replies } from './design/prototype/main-window-material/backend'
import { frozenFixture } from './src/workspace/frozenSelection.fixtures'
const q = new URLSearchParams(location.search)
const scene=q.get('case')
document.documentElement.dataset.theme=q.get('theme') || 'light'
const folder=(id,name,children=[])=>({id,name,children,count:2})
const folders=[folder('F1','人物'),folder('city','街景',[folder('F3','逆光')]),folder('woods','树林',[folder('F2','逆光')])]
const dir=replies.workspace_directories({})
dir.providers.splice(1);dir.status.libraries.splice(1);dir.registrationOrder.splice(1)
const side=dir.providers[0].sidebar
side.folders=folders
const cards=replies.workspace_browse({query:{}}).cards
const rows=Array.from({length:scene==='frozen'?514:scene==='folder'?2:16},(_,i)=>{
 const c=cards[i%cards.length],id=c.id.replace(/^p\d+/, 'p'+(i+1))
 return {...c,id,imageId:id,sources:[{...c.sources[0],imageId:id}]}
})
side.all=rows.length;dir.providers[0].unassigned=0;side.trash=0;side.folders[0].count=rows.length
const entries=['s1','s2','s3'].map((id,i)=>({id,width:400,height:300,createdAt:new Date().setHours(12,30-i,0,0),pinned:false,collected:[],collectionState:'uncollected'}))
const calls=window.calls=[]
const saved=new Set()
const error={code:'libraryMoveBusy'}
let writes=0,receipts=0
Object.assign(replies,{
 ...frozenFixture(()=>rows),
 workspace_browse:({query})=>({cards:query.cursor?rows.slice(500):rows.slice(0,500),nextCursor:rows.length>500&&!query.cursor?'next':null,total:rows.length,status:dir.status}),
 desk_reference_groups:()=>({onDesk:null,favorites:[],recent:[],older:[]}),
 image:({imageId:id})=>({id,originalName:'参考图',collectedAt:1756571097667,sourceLinks:[],versions:{previous:null,newer:[]},taggingFailure:null,width:900,height:1200,folders:[{id:'F1',name:'人物'}],note:{manual:null,sources:[]},deletedAt:null,rating:{imageId:id,suggested:null,manual:null,effective:null}}),
 catalog_image_tags:({imageId})=>({image:{imageId,tags:[],rejected:[]},identities:[]}),
 smart_folders:()=>[],smart_folder_counts:()=>[],pictures_folder:()=>null,pick_share_package_path:()=>null,pick_backup_file:()=>null,
 selection_overview:()=>({tags:[],folders:[],ratings:[]}),
 workspace_top_tags:()=>[],clipboard_has_image:()=>false,copy_reference_image:()=>null,
 workspace_move_to_folder:({targets,from})=>{
  if(scene==='frozen' && ++writes===2) throw error
  return targets.map(({imageId})=>({imageId,before:from?[{folderId:from,addedAt:123,decided:true}]:[]}))
 },
 workspace_undo_move_to_folder:()=>null,
 capture_history:()=>entries.map(c=>saved.has(c.id)?{...c,collectionState:'collected',collected:[{libraryId:'L1',imageId:'img-'+c.id}]}:c),
 collect_captures:({ids,destination,requestId})=>{
  receipts++
  if(q.has('reject') && receipts===2) return new Promise((_,fail)=>setTimeout(()=>fail(error),650))
  if(q.has('reject') && receipts<3) throw error
  const items=ids.map((captureId,i)=>{
   if(receipts===1 && i>0) return {status:'failed',captureId,error}
   saved.add(captureId)
   return {captureId,status:'imported',placementId:'place-'+captureId,folders:[],reference:{libraryId:'L1',imageId:'img-'+captureId}}
  })
  return {requestId,items,destination:destination??{libraryId:'L1',folderId:null},placeLabelParts:{library:'工作参考',folders:[]},warnings:[],memory:null,privateSummary:false}
 }
})
if(scene==='welcome') Object.assign(replies,{
 capture_history:()=>[],workspace_browse:()=>({cards:[],total:0,nextCursor:null,status:replies.workspace_status({})}),plan_legacy_names:()=>({plan:{libraries:[],entries:[],groups:[]},libraries:[]}),
 open_last_library:()=>null,current_library:()=>null,registered_libraries:()=>[],
 workspace_status:()=>({revision:'0',libraries:[]}),
 workspace_directories:()=>({status:replies.workspace_status({}),registrationOrder:[],providers:[]}),
 pick_folder:()=> 'SYNTHETIC/Loose',
 register_library:({root})=>{throw {code:'libraryUnavailable',root,reason:{code:'notALibrary',path:root}}},
})
for(const [name,reply] of Object.entries(replies)) replies[name]=args=>{
 calls.push({name,args:JSON.parse(JSON.stringify(args))})
 return reply(args)
}
installBackend()
await import('./src/main')
