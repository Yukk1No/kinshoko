import {createServer} from "vite";
import fs from "node:fs";
import landscape from "./landscape.cjs";
const fixture=fs.readFileSync("sample.js","utf8");
const srv=await createServer({
 configFile:"../design/prototype/main-window-material/vite.config.ts",
 server:{host:"127.0.0.1",port:14732,strictPort:true,open:false,hmr:false},
 plugins:[{name:"sample-only",enforce:"pre",transform(code,id){
 if(!id.endsWith("/design/prototype/main-window-material/backend.ts"))return;
 if(!code.includes('= () => "/__thumb/";'))throw Error("baseline");
 return code.replace('= () => "/__thumb/";','= (_path:string,protocol?:string) => protocol==="pximg"?"/__px/":"/__thumb/";')+"\n"+fixture
 },configureServer(s){s.middlewares.use((req,res,next)=>{
 const m=/^\/__px\/.*\/(\d+)_p(\d+)\.jpg/.exec(req.url);
 if(!m)return next();
 res.setHeader("Content-Type","image/svg+xml");res.end(landscape(+m[1]-101,+m[2]))
 })}}]});
await srv.listen();console.log(process.pid,srv.httpServer.address());
process.once("SIGTERM",async()=>{await srv.close();process.exit()})
