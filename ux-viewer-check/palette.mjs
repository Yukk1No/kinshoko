import {run,here} from "./runtime.mjs";
import {actions} from "./steps.mjs";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";

const [phase,runId]=process.argv.slice(2);
assert(["a","b","final","seek"].includes(runId));
assert.equal(phase,runId==="final"?"after":"before");
const folder=join(here,"palette",runId);
const report=await run(phase,async({open,p})=>{
  const {sub,library,p3,info,stable,first,picture,captures,snap}=actions(p,open,folder);
  const transitions={};
  for(const name of ["07-details","18-info"]){
    const work=name.startsWith("07");
    if(work)await sub(name);
    else {await library(name);await p3()}
    const pointer=work?[350,338]:[692,411];
    await p.mouse.move(...pointer);
    await p.evaluate(seek=>{
      const events=window.evidence=[];
      if(seek)window.fadeStarted=Promise.withResolvers();
      const el=".insp-stroke > canvas";
      for(const event of ["transitionrun","transitionend","transitioncancel"]) {
        document.addEventListener(event,e=>{
          if(!e.target.matches(el)||e.propertyName!=="opacity")return;
          const c=e.target, css=getComputedStyle(c);
          events.push({event,duration:css.transitionDuration,easing:css.transitionTimingFunction,opacity:css.opacity});
          if(seek&&event==="transitionrun"&&!window.examined){
            const fade=c.getAnimations().find(a=>a.transitionProperty==="opacity");
            if(!fade)throw Error("未捕捉到色卡过渡");
            fade.pause();
            window.examined=fade;
            window.fadeStarted.resolve();
          }
        },true);
      }
    },runId==="seek");
    await info();
    const initial=await p.evaluate(()=>({
      stroke:!!document.querySelector(".insp-stroke"),
      drawn:!!document.querySelector(".insp-stroke canvas[data-on]"),
      running:document.querySelector(".insp-stroke canvas[data-on]")?.getAnimations().length??0
    }));
    await picture(work?"/43/p2/full":"/p3/fit-1600");
    if(runId==="seek"){
      await first(".insp-stroke canvas[data-on]").waitFor({state:"attached"});
      // data-on 表示画布就绪，下一次样式计算才会启动原生过渡。
      await p.evaluate(()=>window.fadeStarted.promise);
      const {seek}=await import("./seek.mjs");
      await seek({name,p,pointer,snap});
    }
    await stable();
    const record=await snap(name,{stroke:true,pointer});
    assert.equal(record.zoom,work?"55%":"67%");
    assert(!record.idle);
    transitions[name]={initial,events:await p.evaluate(()=>window.evidence)};
    console.log(name,JSON.stringify(transitions[name]),record.palette);
  }
  return {captures,transitions};
});
writeFileSync(join(folder,"measurement.json"),JSON.stringify(report,null,2)+"\n");
