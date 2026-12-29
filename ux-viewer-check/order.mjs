import assert from "node:assert/strict";
import {run,here} from "./runtime.mjs";
import {actions} from "./steps.mjs";
import {writeFileSync} from "node:fs";
import {join} from "node:path";

const phase=process.argv[2];
const folder=join(here,"order",phase);
const result=await run(phase,async({p,open})=>{
  const {sub,key,first,picture,resize,snap,info,stable,close,captures}=actions(p,open,folder);
  const icons={};
  for(const method of ["open-first","resize-first"]){
    await sub(method);
    await p.mouse.move(350,338);
    if(method==="resize-first")await resize(640,480);
    await info();
    await stable();
    if(method==="open-first")await resize(640,480);
    const record=async key=>{
      await picture("/43/p2/full");
      await first(".viewer-zoom output").filter({hasText:/^24%$/}).waitFor();
      const s=await snap(key,{stroke:true});
      assert.equal(s.counter,"5 / 6");
      assert.equal(s.titleBox[2],1);
      assert.equal(s.focus,"原图查看器");
      icons[key]=await p.evaluate(()=>[...document.querySelectorAll(".inspector[data-collapsed=false] svg")].map(el=>{
        const r=el.getBoundingClientRect();
        const f=el.closest("button,a");
        return {name:f?.getAttribute("aria-label")||f?.getAttribute("title"),box:[r.x,r.y,r.width,r.height]};
      }).filter(i=>i.box[0]>=540&&i.box[1]<340));
    };
    await record(method);
    if(method==="resize-first"){
      await resize(1040,680);
      await stable();
      await resize(640,480);
      await record("back-to-640");
    }
    await key("i");
    await first(".inspector[data-collapsed=false]").waitFor({state:"hidden"});
    await close();
  }
  return {captures,icons};
});
writeFileSync(join(folder,"measurement.json"),JSON.stringify(result,null,2)+"\n");
