import {launch} from './browser.mjs'
import {run} from './cases.mjs'
const jobs=[]
for(const label of process.argv.slice(2)){
 const [scene,key,w,t]=label.split(':')
 for(const width of w?[Number(w)]:[640,1280])for(const theme of t?[t]:['light','dark'])jobs.push([key,scene,width,theme])
}
const b=await launch()
try{
 const next=async()=>{while(jobs.length) await run(b,...jobs.shift())}
 await next()
}finally{await b.close()}
