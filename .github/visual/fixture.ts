// Temporary source adapter, not an app or test runner. Every response and media asset is synthetic.
import {backend,clean,detail,wallPage,tags,library} from './src/visual-fixtures';
import {shellSettings} from './src/test/backend';
import {emit} from '@tauri-apps/api/event';
const params=new URLSearchParams(location.search),scene=params.get('scene')||'wall',count=Number(params.get('count')||16);
const settings=shellSettings({inspectorOpen:params.get('inspector')==='1',wallDensity:222});
let safe=true;
if(params.get('night'))document.documentElement.dataset.theme='dark';
const names=['雨伞','侧脸','眼睛','暮色','发饰','春山','桥边','月光'], cards=Array.from({length:count},(_,i)=>({id:'img'+(i+1),width:480,height:600,adult:false,thumbnail:'L1/img'+(i+1)+'/256'}));
const folderNames=['本期草图','动态','头发','眼睛','表情','手部','衣饰','鞋靴','饰物','花草','水面','林间','山石','夜景','巷口','建筑','窗格','室内','餐桌','器物','市集','雪景','原野','春日','配色','晴天','远景','人物','雨天','夏日','道具','笔刷','版式','后期'];
const makeFolder=(name,i)=>({name,id:'F'+i,count:i===0?count:i===1?2:0,children:[]});
let folders=Array.from({length:Number(params.get('folders')||31)},(_,i)=>makeFolder(folderNames[i]??('画稿 '+i),i<50?i:i+100));
for(const [k,j] of [[3,1],[27,2],[28,3]])if(folders[k])folders[k].children=[makeFolder('练习',50+j)];
if(scene==='welcome'){Object.assign(library,{name:'我的参考',root:'D:\\参考\\我的参考'})}
const owner={...library,name:scene==='welcome'?library.name:'插画参考'}, fullName=id=>names[(+id.slice(3)-1)%8]+' · '+id.slice(3)+'.png';
const fMap=Object.fromEntries(folders.flatMap(x=>[x,...x.children]).map(x=>[x.id,x]));
let member=new Map(cards.map((c,i)=>[c.id,new Set(i<2?['F0','F1']:['F0'])])),trash=new Set(),calls=[],pinned=[];
const info=id=>({...detail(id,null),width:480,height:600,originalName:fullName(id),folders:[...member.get(id)||[]].map(folderId=>({id:folderId,name:fMap[folderId].name}))});
const data={current:scene==='welcome'?null:owner,folders,members:member,trash,pinned,actions:calls,emit,images:cards,info};
window.data=data;
let rev=0;
const subscription={enabled:true,login:{state:'loggedOut'},signingIn:params.has("pending"),checking:false,newCount:0,backoffUntil:null};
const at={unixMs:1796795262698,offsetMinutes:480};
const restoreFile={path:'E:/备份.ksk',preview:{packageId:'p1',snapshot:{id:'s1',createdAt:at,libraries:[{id:'A',name:'场景参考'},{id:'B',name:'练习'}],groups:[{id:'g1',name:'雨景'}],skipped:[]},groupLibraries:[{group:'g1',libraries:['B'],createdAt:at.unixMs}],settings:true,skippedSections:[]},copies:{libraries:[],groups:[]},settingsDefault:true};
const known={inspect_tag_catalog:{libraries:[],catalog:{revision:1,tags:[],mappings:[]}},pick_folder:'E:/绘画',pin_diagnostics:0,diagnostics_report:'Kinshoko · 模拟诊断信息\nWindows · 模拟环境\nWebView2 · 139.0\n显示器 · 1280 × 800',export_diagnostics:false,backup_preview:{scope:{libraries:[{id:'L1',name:'插画参考'}],groups:[],steps:[],uncovered:[]},estimate:{totalBytes:52100000,newBytes:52100000,originals:16,newOriginals:16,unavailable:[]},targetAvailable:false,targetFreeBytes:null},pick_backup_file:'E:/备份.ksk',open_package:()=>({kind:'backup',view:restoreFile}),plan_restore_names:({libraries})=>libraries.map(({id,name,chosen})=>({id,name:chosen?.trim()||name+'（恢复）',taken:false})),pick_files:['D:/Demo/umbrella.png','D:/Demo/face.jpg','D:/Demo/eye.webp'],is_maximized:false,take_open_request:null,update_status:{state:'upToDate'},plan_legacy_names:{plan:{revision:1,groups:[]},libraries:[]},backup_status:{plan:{target:null,selection:{kind:'all'},lastSuccess:null,lastSnapshot:null,lastFailure:null,due:false},running:null,lastReport:null,packageExport:null,restoring:null},app_info:{productName:'Kinshoko',version:'1.3.0-beta.6'},double_click:null,ui_scale:100,interface_language:params.get('lang')||'zh-CN',log_frontend:({message})=>{window.reviewLog.push(message.slice(0,250));return null},log_timing:null,runtime_status:{webview2:"139.0",assessment:{problems:[]}},subscription_status:subscription,subscriptions:[],subscription_previews:[],shell_settings:()=>settings,change_setting:({change})=>{settings[change.kind]=change.open??change.on??change.width??change.value;return settings},capture_history:params.has('snips')?Array.from({length:4},(_,i)=>({id:"clip"+(i+1),width:480,height:600,createdAt:1796795262698-5400000*i,pinned:i===1,collected:[],collectionState:"uncollected"})):[],reference_groups:[],desk_reference_groups:{onDesk:null,favorites:[],recent:[],older:[]},pictures_folder:'D:\\参考',file_drop_ack:null,tagging_status:{state:'starting'},workspace_sidebar:()=>({folders,trash:trash.size,all:cards.length-trash.size}),workspace_browse:({query})=>{
 const scope=query.scope?.scope||query.scope||{};let body=cards.filter(c=>(scope.kind==='trash')===trash.has(c.id)&&(!scope.kind?.startsWith('folder')||member.get(c.id)?.has(scope.id)));
 if(query.conditions?.conditions?.length)body=body.filter((c,i)=>i%3===0);
 return wallPage({cards:body,nextCursor:null,total:body.length},owner,'fixture-'+rev);
},image:({imageId})=>info(imageId),edit:({ids,edits})=>{for(let edit of edits){for(let id of ids){if(edit.kind==='addToFolder')member.get(id)?.add(edit.folderId);if(edit.kind==='removeFromFolder')member.get(id)?.delete(edit.folderId);if(edit.kind==='delete')trash.add(id);if(edit.kind==='restore')trash.delete(id)}if(edit.folderId)fMap[edit.folderId].count=[...member.values()].filter(set=>set.has(edit.folderId)).length}const out=ids.map(info);setTimeout(()=>emit('library-event',{kind:'listStale',libraryId:'L1'}),80);return out},
remove_direct_preview:({libraryId,folderId,ids})=>{const inParent=ids.filter(id=>member.get(id)?.has(folderId));for(let id of inParent)member.get(id).delete(folderId);fMap[folderId].count=[...member.values()].filter(set=>set.has(folderId)).length;
 if(inParent.length)setTimeout(()=>emit('library-event',{kind:'listStale',libraryId}),80); return {changed:inParent.length,ignored:ids.length-inParent.length}},
pin_reference:(args)=>{pinned.push(args);return null},pin_image:(args)=>{pinned.push(args);return null},
remember_import_destination:null,remember_new_library_parent:null,share_export_preview:{imageCount:count,totalBytes:10394255,smartFolderNeeds:[]},preview_library_export:{count:count,bytes:10394255}};

// Synthetic subscription responses. The real IPC URL translator routes all images to the isolated loopback origin.
if(params.get('sub')==='1'){
 const artists=['橙花','小舟','林和','Daylight','柴崎遥','Y. Aoki','纸灯','夏至'];
 const account={userId:'99901',name:'画稿',explicitAllowed:params.has('unsealed'),avatar:''};
 const works=names.concat(names).map((title,i)=>{const count=i===1?3:i===5?5:1;const pages=Array.from({length:count},(_,j)=>{const url='https://i.pximg.net/img'+(1+i+j)+'/preview';return {sourcePage:j,preview:url,large:url,original:url}});return {id:String(510000+i),kind:'illustration',title,artist:{userId:String(100+i%8),name:artists[i%8],avatar:null},tags:[],explicit:i===4&&params.has('unsealed'),width:480,height:600,pageCount:count,pagesComplete:true,pages,postedAt:Date.now()-5700000,bookmarked:i===0||i===2,followed:true,pageUrl:''}});
 const received=works.slice(1,3).map((w,i)=>({workId:w.id,libraries:[{libraryId:'L1',name:owner.name,pages:[0]}],coverage:{kind:'known',missing:i===0?[1,2]:[]}}));
 const rows=artists.map((name,i)=>({userId:String(100+i),name,avatar:null,follow:'public',followSeenAt:Date.now(),subscription:null,received:i===1||i===2?1:0,lastReceivedAt:null,previewWorks:works.slice(i,i+3).map(w=>({workId:w.id,page:0,url:w.pages[0].preview,rating:'general'}))}));
 const sync={complete:true,lastFullSyncAt:Date.now(),lastHeadCheckAt:null,running:null,error:null};
 Object.assign(known,{subscription_old_images:[],subscription_status:{...subscription,login:{state:params.has('expired')?'expired':'loggedIn',account}},subscription_artist_profile:({userId})=>({kind:"fresh",artist:{userId,name:artists[Number(userId)-100],avatar:null},bio:null}),subscription_browse:({feed})=>({works:feed.kind==='search'?[]:works,next:null}),subscription_collected:()=>received,subscription_collect:({work})=>({collected:work.pageCount,already:0,failed:0,skipped:false}),subscription_set_bookmark:null,subscription_mark_seen:null,subscription_search_artists:()=>({artists:[],next:null}),artist_directory_read:({safeMode})=>({context:{ownerUserId:account.userId,safeMode},revision:1,rows,sync}),artist_directory_sync:()=>sync});
 if(params.has("fail")){
  let fail=true;
  const cmd=params.get('fail')==='local'?'subscription_collect':'subscription_set_bookmark';
  const success=known[cmd];known[cmd]=(args)=>{if(fail){fail=false;throw {code:"subscriptionSource",reason:{code:"network"}}}return success?.(args)??null};
 }
 window.subFixture={works,received,rows}
}

if(params.has('desk')){
 const entry=(id,i)=>({id:'member-'+id,libraryId:'L1',imageId:id,sourceWidth:480,sourceHeight:600,crop:null,pinned:true,placement:{x:464+i*28,y:176+i*28,scale:.8,rotation:0,flipH:false,flipV:false},addedAt:at.unixMs});
 const entries=params.get('desk')==='empty'?[]:['img1','img2','img3'].map(entry);
 const summary=()=>({id:"demo-desk",name:"雨中侧脸",memberCount:entries.length,createdAt:at.unixMs,updatedAt:at.unixMs,libraryIds:["L1"],problem:null});
 const view=()=>({group:{...summary(),members:entries.map(e=>({...e}))},members:entries.map(e=>({memberId:e.id,state:{kind:"available",sealed:false},libraryId:e.libraryId,imageId:e.imageId}))});
 if(params.get('desk')==='closed')entries.forEach(e=>e.pinned=false);
 if(params.get('desk')==='locked')entries[1].locked=true;
 if(params.get('desk')==='mixed')entries[2].pinned=false;
 let version=0, original=null, token=null, pending=null, saved=null;
 const emitGroup=()=>setTimeout(()=>emit("state-changed",{topics:["reference-groups"]}),30);
 const active=()=>entries.filter(e=>e.pinned);
 const reset=()=>{version++;token=null; original=null; saved=null;};
 const preview=({groupId})=>{
  const pins=active();if(groupId!=='demo-desk'||pins.length<2||pins.length>4||pins.some(x=>x.locked))return null;
  const slot=Math.floor((800-36-10*(pins.length-1))/pins.length);
  const box=(e,{x,y,scale})=>({x,y,width:Math.round((e.crop?.width??480)*scale),height:Math.round((e.crop?.height??600)*scale)});
  const sizes=pins.map(e=>Math.floor(Math.min(302/(e.crop?.width??480),slot/(e.crop?.height??600),1)*1e9)/1e9);
  const column=right=>pins.map((e,i)=>{
   const r=box(e,{x:18,y:18+i*(slot+10),scale:sizes[i]});
   return {...r,x:right?1262-r.width:18,y:r.y+Math.floor((slot-r.height)/2)};
  });
  const current=pins.map(e=>box(e,e.placement));
  token='demo-'+version;
  pending={token,width:1280,height:800,current,left:column(false),right:column(true),restore:original};
  return pending;
 };
 const arrange=({groupId,token:submitted,action})=>{
  if(groupId!=='demo-desk'||submitted!==token||!pending?.[action])return {kind:'stale'};
  const status=window.deskSample.next; window.deskSample.next=null;
  if(status)return status;
  if(!saved)saved=active().map(e=>({...e.placement}));
  original=action==='restore'?null:original??pending.current;
  active().forEach((e,i)=>{const r=pending[action][i];const slot=Math.floor((800-36-10*(active().length-1))/active().length);
   e.placement=action==='restore'?saved[i]:{...e.placement,x:r.x,y:r.y,scale:Math.floor(Math.min(302/(e.crop?.width??480),slot/(e.crop?.height??600),1)*1e9)/1e9}});
  if(action==='restore')saved=null;
  version++;token=null;emitGroup();return {kind:'applied'};
 };
 const repin=({groupId})=>{
  const closed=entries.filter(e=>!e.pinned);if(groupId!=='demo-desk')return {opened:0,failed:0};
  for(const e of closed)e.pinned=true;reset();emitGroup();return {opened:closed.length,failed:0};
 };
 Object.assign(known,{desk_reference_groups:()=>({onDesk:entries.length?summary().id:null,favorites:[],recent:entries.length?[summary()]:[],older:[]}),reference_groups:()=>entries.length?[summary()]:[],reference_group:()=>view(),preview_desk_layout:preview,place_desk_layout:arrange,repin_all_group_members:repin,pin_reference:(args)=>{reset();pinned.push(args);let item=entry(args.imageId,entries.length);item.crop=args.crop??null;const sw=item.crop?.width??480, sh=item.crop?.height??600, scale=Math.min(1,768/sw,480/sh), w=Math.round(sw*scale), h=Math.round(sh*scale);
 item.placement.scale=scale;
 item.placement.x=Math.min(1280-w,Math.max(0,args.shown.x+Math.floor(args.shown.width/2)+16-Math.floor(w/2)));
 item.placement.y=Math.min(800-h,Math.max(0,args.shown.y+Math.floor(args.shown.height/2)+16-Math.floor(h/2)));if(!entries.find(e=>e.imageId===args.imageId))entries.push(item);setTimeout(()=>emit("state-changed",{topics:["reference-groups"]}),60);return null}});
 window.deskSample={entries,view,close:()=>{entries.forEach(e=>e.pinned=false);reset();emitGroup()},manual:()=>{entries[0].placement.x+=10;reset();emitGroup()}};
}
Object.assign(known,{remember_pixiv_destination:null,remember_subscription_destination:null,save_memory:()=>({importDestination:null,newLibraryParent:null,pixivDestination:params.has("remember")?{libraryId:"L1",folderId:null}:null})});const fake=backend(data.current,clean,known,!params.has('unsealed'));
window.fake=fake;window.misses=[];
window.__TAURI_INTERNALS__.convertFileSrc=(path,protocol)=>location.origin+'/art/'+(protocol||'thumb')+'/'+path;
const real=window.__TAURI_INTERNALS__.invoke;
window.__TAURI_INTERNALS__.invoke=async(cmd,args,...rest)=>{try{return await real(cmd,args,...rest)}catch(e){if(String(e).includes('fake backend: no reply'))window.misses.push(cmd);throw e}};
await import('./src/main');









