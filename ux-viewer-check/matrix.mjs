import {run,here} from "./runtime.mjs";
import {actions} from "./steps.mjs";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
const [phase,group,repeat]=process.argv.slice(2);
if(repeat)assert(group==="sub" && phase==="after" && /^repeat[12]$/.test(repeat));
assert(["sub","file","sparse"].includes(group));
const folder=join(here,repeat||phase);
const report=await run(phase,async({p,open})=>{
  const {first,key,frame,resize,settle,title,picture,counter,sub,library,p3,info,captures,snap,close}=actions(p,open,folder);
  const returns=[];
  for(const l of repeat?["cn"]:["cn","en"]){
    const lang=l==="cn"?"zh-CN":"en";
    const pageLabel=n=>l==="cn"?"第 "+n+" 页":"page "+n;
    const label="山间的晨雾与松枝逆光练习_远景层次与水面反光_春夏配色对照_第二轮修订";
    const full=n=>group==="file"?label+"_p1002.png":label+(l==="cn"?"，":", ")+pageLabel(n);
    async function check(id,n,options={}){
      if(repeat)options.photo=id==="details-640";
      const r=await snap(id+"-"+l,options);
      assert.equal(r.title,full(n));
      assert.equal(r.scrollX,0);
      assert.equal(r.drag,"deep");
      const visible=r.titleBox[2]>1;
      if(visible){
        r.accessibility=await title.ariaSnapshot();
        assert(r.titleBox[0]+r.titleBox[2] <= r.nav[0],id);
      }
      if(phase==="after"){
        const expected=group==="file"?"_p1002.png":pageLabel(n);
        assert.equal(r.suffix.trim(),expected);
        if(visible){
          assert(r.tail[0]+r.tail[2]<=r.titleBox[0]+r.titleBox[2]+0.1,JSON.stringify(r));
          assert(r.head[2]===0||r.head[2]>=24,JSON.stringify(r));
        }
      }
      return r;
    }
    async function hover(id,n,photo){
      await title.hover();
      await first(".k-tip").filter({hasText:full(n)}).waitFor();
      const hint=await check(id,n,{pointer:null,photo});
      assert.equal(hint.tip,full(n));
      await p.mouse.move(405,344);
      await first(".k-tip").waitFor({state:"hidden"});
    }
    if(group==="sub"){
      await sub("订阅-"+l,lang,1280,800);
      const start=await check("work-1280",2);
      assert.equal(start.counter,"5 / 6");
      await resize(1040,680);
      await check("work-1040",2,{photo:l==="cn"});
      await hover("work-tip",2,l==="cn");
      await p.mouse.wheel(0,-240);
      const zoom=first(".viewer-zoom output");
      await zoom.filter({hasNotText:"76%"}).waitFor();
      assert(parseInt(await zoom.innerText())>76);
      await key("ArrowLeft");
      await picture("/43/p1/full");await counter("4 / 6");await zoom.filter({hasText:"76%"}).waitFor();
      await check("work-prev",1,{photo:false});
      await key("ArrowRight");await picture("/43/p2/full");await counter("5 / 6");
      await first(".viewer[data-idle]").waitFor();
      const still=await check("work-idle",2,{photo:false,pointer:null});
      assert(still.idle);
      await resize(640,480);
      await zoom.filter({hasText:/^48%$/}).waitFor();
      await check("work-640",2);
      await info();
      await zoom.filter({hasText:/^24%$/}).waitFor();
      const narrow=await check("details-640",2,{stroke:true,photo:l==="cn"});
      assert(narrow.titleBox[2]<=1);
      if(repeat){
        const icons=await p.evaluate(()=>[...document.querySelectorAll(".inspector[data-collapsed=false] svg")].map(el=>{
          const r=el.getBoundingClientRect();
          return {name:el.closest("button")?.getAttribute("aria-label"),box:[r.x,r.y,r.width,r.height]};
        }).filter(item=>item.box[0]>=540&&item.box[1]<340));
        return {captures,icons};
      }
      for(const w of [700,714,730,776,810,900,970,1040]){
        await resize(w,560);
        await check("details-"+w,2,{stroke:true,photo:w===714});
      }
      await key("ArrowRight");await picture("/43/p3/full");await counter("6 / 6");
      await key("ArrowRight");await picture("/43/p3/full");await counter("6 / 6");
      for(const w of [900,904,916,930,960,970,998,1040]){
        await resize(w,560);
        const end=await check("end-"+w,3,{stroke:true,photo:w===900});
        assert(end.disabledNext);
        if(w===900)await hover("end-tip",3,l==="en");
      }
      await key("i");await first(".inspector[data-collapsed=false]").waitFor({state:"hidden"});
      await resize(640,480);
      await check("last-640",3,{photo:l==="cn"});
      await resize(1280,800);
      const focused=await close();
      assert.equal(focused,"following:43:p2");
      returns.push({lang,focused});
    }
    if(group==="file"){
      await library("图库-"+l,lang,1280,800);
      await p3();
      await check("file-1280",3,{photo:l==="cn"});
      await hover("file-tip",3,l==="en");
      await info();
      await first('.viewer-image[src*="/p3/fit-"]').waitFor();
      await settle();
      for(const w of [1280,1040,1000,986,970,960,950,900,800,714,640]){
        await resize(w,w===640?480:w===1280?800:620);
        await picture("/p3/fit-");
        await check("file-info-"+w,3,{stroke:true,photo:w===970||w===714||w===986&&l==="cn"});
        if(w===970)await hover("file-tight-tip",3,false);
      }
      await resize(1280,800);
      await first(".viewer-back").click();
      await first(".viewer").waitFor({state:"detached"});
      await settle();
      const focused=await p.evaluate(()=>document.activeElement.dataset.wallItem);
      assert.equal(focused,"p2");
      returns.push({lang,focused});
    }
    if(group==="sparse"){
      await sub("可见第二张为原作第十二页-"+l,lang,1280,800,"42","&sparse=1");
      const twelfth=await check("original-12",12);
      assert.equal(twelfth.counter,"2 / 2");
      await hover("original-tip",12,false);
      await key("ArrowLeft");await picture("/42/p1/full");await counter("1 / 2");
      await check("original-first",1,{photo:false});
      await key("ArrowRight");await picture("/42/p2/full");await counter("2 / 2");
      await check("original-next",12,{photo:false});
      const focused=await close();assert.equal(focused,"following:42:p1");
      returns.push({lang,focused});
    }
  }
  return {captures,returns};
});
// 大矩阵按语言分开，每行一个状态。输入、调用和来源只存一份。
export function matrixReport(folder,group,report){
  const {captures,...metadata}=report;
  for(const language of ["cn","en"]){
    const entries=captures.filter(item=>item.id.endsWith("-"+language));
    const lines=entries.map(row=>JSON.stringify(row));
    writeFileSync(join(folder,group+"-"+language+".json"),"[\n"+lines.join(",\n")+"\n]\n");
  }
  writeFileSync(join(folder,group+".json"),JSON.stringify(metadata,null,2)+"\n");
}
if(repeat)writeFileSync(join(folder,"measurement.json"),JSON.stringify(report,null,2)+"\n");
else matrixReport(folder,group,report);
