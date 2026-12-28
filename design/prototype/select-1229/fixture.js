import {replies} from '../main-window-material/backend'
const opts = new URLSearchParams(location.search)
const dirs=replies.workspace_directories
replies.workspace_directories=()=>{const result=dirs();result.providers[0].sidebar.all=24;result.providers[1].sidebar.all=0;return result}
const base = replies.workspace_browse
const shape = [1,1,1,1,1.3,0.77,1.4,0.8,1,1.2,0.7,1]
const art = i => 'p'+i+'-900x900'
function card(i){
  const id=art(i)
  return {id,imageId:id,libraryId:'L1',width:900,height:Math.round(900*shape[(i-1)%12]),adult:false,
    sources:[{imageId:id,libraryId:'L1',libraryName:'工作参考',unavailable:null,matches:true,deleted:false}]}
}
const pages=[1,2,3,4].map(card)
const stack={...pages[0],set:{key:'pixiv:701',pages}}
const others=Array.from({length:20},(_,i)=>card(i+5))
const works=[1,...others.map((_,i)=>i+5)].map(i=>{
  const id=String(700+i)
  const pages=Array.from({length:i===1?4:1},(_,sourcePage)=>{
    // Parsed by pixivImageSrc, only the local mock protocol receives the suffix.
    const url='https://i.pximg.net/'+art(i+sourcePage)+'/local'
    return {sourcePage,preview:url,large:url,original:url}
  })
  return {id,kind:'illustration',title:'远山与潮水的色彩研究　冬日傍晚的金色余晖与山间云海 '+id,
    artist:{userId:'77',name:'样例画室'},tags:[],explicit:false,width:900,height:card(i).height,
    pages,pageCount:pages.length,pagesComplete:true,postedAt:0,bookmarked:i===1||i===6,followed:false,pageUrl:''}
})
const have=new Map([['701',[1]],['706',[0]]])
window.calls=[]
window.failNext=false
Object.assign(replies,{
  workspace_browse(args){
    const cards=opts.has('set')&&args.query.stackSets?[stack,...others]:[...pages,...others]
    return {...base(args),cards,total:cards.length,images:24}
  },
  desk_reference_groups:()=>({onDesk:null,favorites:[],recent:[],older:[]}),
  pin_reference:()=>null,
  artist_directory_read:()=>({context:{ownerUserId:'12',safeMode:true},revision:1,rows:[],sync:replies.artist_directory_sync()}),
  artist_directory_sync:()=>({complete:true,lastFullSyncAt:Date.now(),lastHeadCheckAt:Date.now(),running:null,error:null}),
  subscription_old_images:()=>[],
  subscriptions:()=>[],
  subscription_status:()=>({enabled:true,login:{state:'loggedIn',account:{userId:'12',name:'样例',explicitAllowed:false,avatar:''}},signingIn:false,checking:false,newCount:0,backoffUntil:null}),
  subscription_browse:async()=>{
    if(opts.has('hold')) await new Promise(resolve=>window.release=resolve)
    return {works:opts.has('empty')?[]:works,next:null}
  },
  subscription_collected:({works})=>works.map(({workId,pageCount})=>{
    const pages=have.get(workId)||[]
    return {workId,libraries:pages.length?[{libraryId:'L1',name:'工作参考',pages}]:[],
      coverage:{kind:'known',missing:Array.from({length:pageCount},(_,i)=>i).filter(p=>!pages.includes(p))}}
  }),
  remember_pixiv_destination:()=>null,
  subscription_collect({work,selection,destination}){
    const old=have.get(work.id)||[]
    const requested=selection.kind==='pages'?selection.pages:work.pages.map(p=>p.sourcePage)
    const fresh=requested.filter(p=>!old.includes(p))
    const failed=window.failNext
    window.failNext=false
    window.calls.push({id:work.id,selection,destination,failed,fresh:failed?[]:fresh})
    if(!failed) have.set(work.id,old.concat(fresh))
    return {collected:failed?0:fresh.length,already:selection.kind==='missing'?0:requested.length-fresh.length,failed:failed?fresh.length:0,skipped:false}
  }
})
for (const name of Object.keys(replies)){
  const fn=replies[name]
  replies[name]=args=>{
    if(/pin|reference|select|copy|freeze/.test(name)) window.calls.push({name,args})
    return fn(args)
  }
}
await import('../main-window-material/main.tsx')
