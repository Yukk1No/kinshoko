const mode=params.get("case")||"regular";
const db=window.audit={mode,calls:[],fail:{},pause:{},stored:[{workId:"101",libraryId:"L1",pages:[0]},{workId:"104",libraryId:"L2",pages:[0]}],
 memory:params.has("remember")?{libraryId:"L2",folderId:"G2"}:null,state:mode==="guest"?"loggedOut":"loggedIn",rev:1,
 release(key){this.pause[key]?.done();delete this.pause[key]},
 wait(key){let done;const p=new Promise(r=>done=r);this.pause[key]={p,done}},
 async expire(){this.state="expired";await emit("subscription-status",subStatus());await emit("state-changed",{topics:["subscription"]})}};
if(mode==="slow")db.wait("browse");
if(mode==="network")db.fail.browse=1;
if(mode==="ledger")db.fail.ledger=100;
if(mode==="pending")db.wait("ledger");
if(mode==="directory")db.fail.dir=100;
const delay=async(key,ms=10)=>{
 await db.pause[key]?.p;
 if((db.fail[key]??0)>0){db.fail[key]--;throw key==="ledger"||key==="dir"?{code:"subscriptionStore",detail:"synthetic"}:{code:"subscriptionSource",reason:{code:"network"}}}
 await new Promise(r=>setTimeout(r,ms))};
const names=["小岚","落日余晖研究所｜色彩与构图练习记录 2026 冬季作品集・Illustration Atelier","紺野イオ","皆川","なつな","青森","YUME 風景研究室","春分","宵月","画室 010","夏野川","美玲"];
const artist=i=>({name:names[i],userId:String(31+i)});
const px=(id,n=0)=>"https://i.pximg.net/c/540x540_70/img-master/"+id+"_p"+n+".jpg";
const titles=["逐光","沿岸的暮色","夏末 · 旅の記憶","琉璃色","灯塔与云","松林","漫长的冬天，晨光掠过早春的群山，云层在远处散开，第一班列车呼啸而过","春日","留白","归途","明暗练习","海与山"];
function make(i,a=i%names.length){
 const id=String(101+i),pageCount=i===0?4:i===5?3:i===8?8:1;
 const pages=Array.from({length:pageCount},(_,j)=>({sourcePage:j,preview:px(id,j),large:px(id,j),original:i===4?null:px(id,j)}));
 const [width,height]=[[900,1150],[1280,860],[960,960],[840,1210],[1350,900],[800,1100]][i%6];
 return {id,title:titles[i%titles.length],artist:artist(a),kind:i===4?"animation":"illustration",pages,pageCount,pagesComplete:true,width,height,
 tags:["オリジナル","風景","山","夕暮れ","光","雲","配色","空","遠景",i%2?"水面":"景色"].map(name=>({name})),explicit:false,
 postedAt:Date.UTC(2026,10,18-i),bookmarked:i===3,followed:true,pageUrl:"https://www.pixiv.net/artworks/"+id}}
const feed=Array.from({length:24},(_,i)=>make(i));
let list=[1,3,4,6,8,9].map(i=>sub(i,{name:names[i],libraryId:i%2?"L1":"L2",includeExplicit:false,includeManga:false,backlog:{kind:"newOnly"}}));
function sub(i,s){return {...s,id:"s"+(31+i),target:{kind:"pixivArtist",userId:String(31+i)},since:null,skipped:0,createdAt:Date.now()-86400000,lastCheckedAt:Date.now()-925000,lastError:null,lastFailedAt:null}}
function subStatus(){return {enabled:true,login:db.state==="loggedOut"?{state:db.state}:{state:db.state,account:{name:"习作账号",avatar:"",explicitAllowed:false,userId:"1"}},signingIn:false,checking:false,newCount:0,backoffUntil:null}}
function directory(safeMode=true){
 return {context:{ownerUserId:"1",safeMode},revision:db.rev,sync:{complete:true,lastFullSyncAt:Date.now()-5000,lastHeadCheckAt:null,running:null,error:null},
 rows:names.map((name,i)=>{
 const who=artist(i),subscription=list.find(s=>s.target.userId===who.userId)??null;
 return {...who,avatar:null,follow:"public",followSeenAt:Date.now(),subscription,received:subscription?3*i:0,lastReceivedAt:subscription?Date.now()-i*86400000:null,
 previewWorks:[0,1,2].map(j=>({workId:String(101+i+j),page:0,url:px(101+i+j),rating:"general"}))}})}}
function read({works}){
 return works.map(({workId,pageCount})=>{
 const libs=libraries.map(l=>({name:l.name,libraryId:l.id,pages:[...new Set(db.stored.filter(s=>s.workId===workId&&s.libraryId===l.id).flatMap(s=>s.pages))].sort((a,b)=>a-b)})).filter(l=>l.pages.length);
 const have=libs.flatMap(l=>l.pages);
 return {workId,libraries:libs,coverage:{kind:"known",missing:Array.from({length:pageCount},(_,i)=>i).filter(n=>!have.includes(n))}}})}
Object.assign(replies,{
 change_setting:a=>{const c=a.change||a.setting||a;if(c.kind==="inspectorOpen")settings.inspectorOpen=c.open;if(c.kind==="inspectorWidth")settings.inspectorWidth=c.width;return {...settings}},
 subscription_status:subStatus,subscriptions:()=>list,subscription_previews:()=>[],subscription_old_images:()=>[],subscription_mark_seen:()=>null,
 subscription_browse:async({feed:f})=>{await delay("browse",40);return {next:null,works:mode==="empty"&&f.kind==="following"?[]:f.kind==="artist"?(f.manga?[]:feed.map((w,i)=>make(i,+f.userId-31))):feed}},
 subscription_work:({illustId})=>feed.find(w=>w.id===illustId)??null,
 subscription_artist_profile:({userId})=>({kind:"fresh",artist:{...artist(+userId-31),avatar:null},bio:"记录走过的路和看过的风景。"}),
 artist_directory_read:async a=>{await delay("dir");return directory(!!a.safeMode)},
 artist_directory_sync:()=>directory().sync,
 artist_subscriptions_set:async a=>{
 const writes=a.desired.map(({userId,subscription})=>{
 const prev=list.find(s=>s.target.userId===userId);list=list.filter(s=>s.target.userId!==userId);
 if(subscription)list.push(sub(+userId-31,subscription));
 return {userId,outcome:subscription?(prev?"changed":"inserted"):"removed"}});
 db.rev++;await emit("state-changed",{topics:["subscription","artist-directory"]});await emit("artist-directory",{ownerUserId:"1",revision:db.rev});
 return {writes,snapshot:directory(!!a.safeMode),subscriptions:list}},
 save_memory:()=>({pixivDestination:db.memory,subscriptionDestination:null,importDestination:null,captureDestination:null,newLibraryParent:null}),
 remember_pixiv_destination:({destination})=>{db.memory=destination;return null},
 remember_subscription_destination:()=>null,
 subscription_collected:async a=>{await delay("ledger",35);return read(a)},
 subscription_collect:async({work,selection,destination})=>{
 await delay("collect"+work.id,160);await delay("collect");
 let ns=selection.kind==="pages"?selection.pages:work.pages.map(p=>p.sourcePage);
 const have=db.stored.filter(s=>s.workId===work.id).flatMap(s=>s.pages);
 const todo=selection.again?ns:ns.filter(n=>!have.includes(n));
 const failed=db.partial&&todo.length?1:0;db.partial=false;
 const saved=todo.slice(0,todo.length-failed);
 if(saved.length)db.stored.push({workId:work.id,...destination,pages:saved});
 return {collected:saved.length,already:ns.length-todo.length,failed,skipped:false}},
 subscription_set_bookmark:async a=>{await delay("bookmark",60);const w=feed.find(w=>w.id===a.illustId);if(w)w.bookmarked=a.on;return null},
 subscription_set_follow:()=>null});
for(const [k,r] of Object.entries(replies)){
 replies[k]=async a=>{
 const entry={command:k,t:Math.round(performance.now()),args:k.startsWith("subscription")||k.startsWith("artist_")||k.startsWith("remember_")||k==="change_setting"?{...a,...(a.work?{work:a.work.id}:{})}:undefined};db.calls.push(entry);
 try{const result=await r(a);if(k==="subscription_collect"||k==="subscription_collected"||k==="save_memory")entry.result=result;return result}
 catch(e){entry.error=e;throw e}}}
db.missing=missing;
