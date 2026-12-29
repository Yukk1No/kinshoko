import assert from "node:assert/strict";
import {hash} from "./runtime.mjs";
import {writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";

export function actions(p,open,folder) {
  mkdirSync(folder,{recursive:true});
  const first=s=>p.locator(s).first(), key=k=>p.keyboard.press(k);
  const button=name=>p.getByRole("button",{name,exact:true});
  const frame=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  const settle=async()=>{
    await frame();
    await p.evaluate(async()=>{
      const finite=document.getAnimations().filter(a=>a.playState==="running" && a.playbackRate>0 && a.effect.getComputedTiming().endTime<1200);
      await Promise.allSettled(finite.map(a=>a.finished));
    });
    await frame();
  };
  const resize=async(width,height)=>{
    await p.setViewportSize({width,height});
    await p.mouse.move(170,315);
    await settle();
  };
  const title=first(".viewer-title");
  const picture=async path=>{
    const item=first(':is(.viewer:not([data-flight]),.capture-viewer[data-flight=fade-in]) .viewer-image[src*="'+path+'"]');
    await item.waitFor();
    await item.evaluate(el=>el.decode());
    return item;
  };
  const counter=async value=>first("[data-viewer-index]").filter({hasText:value}).waitFor({state:"attached"});
  async function sub(label,lang="zh-CN",width=1040,height=680,id="43",query=""){
    await open(label,"theme=dark&lang="+lang+query,width,height);
    await button(lang==="en"?"Subscriptions":"订阅").click();
    await first('.pw-card[data-work="'+id+'"]').dblclick();
    const tile=first('.is-tray-page[data-work="'+id+'"][data-page="1"]');
    await tile.waitFor();await settle();await tile.dblclick();
    await picture("/"+id+"/p2/full");
    await counter(id==="43"?"5 / 6":query.includes("sparse")?"2 / 2":"2 / 6");
    await settle();
  }
  async function library(label,lang="zh-CN",width=1440,height=900,query=""){
    await open(label,"theme=light&ground=dark&lang="+lang+query,width,height);
    await first(".card[data-id=p1]").dblclick();
    await picture("/p1/fit-");
    await settle();
  }
  async function p3(){
    for (const n of [2,3]) {
      await first(".viewer-navigation button:last-of-type").click();
      await picture("/p"+n+"/fit-");
    }
    await title.filter({hasText:"_p1002.png"}).waitFor({state:"attached"});
    await settle();
  }
  async function info(){
    await key("i");
    await first(".inspector[data-collapsed=false] .insp-stroke").waitFor();
  }
  const active=".inspector[data-collapsed=false] .insp-stroke canvas[data-on]";
  async function stable(){
    await first(active).waitFor({state:"attached"});
    await settle();
    const current=await palette();
    assert(current && current.opacity===1 && !current.running && !current.busy && !current.hover);
    assert.deepEqual(current.bitmap,current.box.slice(2).map(d=>2*d));
    await frame();
    assert.deepEqual(await palette(),current);
    return current;
  }
  async function palette() {
    return p.evaluate(async selector=>{
      const c=document.querySelector(selector);
      if(!c)return null;
      const s=c.parentElement,r=s.getBoundingClientRect();
      // 只从独立的只读副本取 RGBA，避免对应用画布反复 getImageData 改变渲染路径。
      const copy=new OffscreenCanvas(c.width,c.height).getContext("2d",{willReadFrequently:true});
      copy.drawImage(c,0,0);
      const pixels=copy.getImageData(0,0,c.width,c.height).data;
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",pixels)),d=>d.toString(16).padStart(2,"0")).join("");
      return {
        rgba:hash,bitmap:[c.width,c.height],box:[r.x,r.y,r.width,r.height], medium:s.dataset.medium,
        opacity:Number(getComputedStyle(c).opacity),running:c.getAnimations().some(a=>a.playState==="running"),
        busy:s.getAttribute("aria-busy")==="true", hover:s.matches(":hover")||s.matches(":focus-within"),
        colors:[...s.querySelectorAll("button")].map(b=>b.style.getPropertyValue("--own"))
      };
    },active);
  }
  async function measure(){
    return p.evaluate(()=>{
      const q=s=>document.querySelector(s);
      const box=s=>{
        const el=q(s); if(!el)return null;
        const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height];
      };
      const text=s=>q(s)?.textContent, a=document.activeElement, img=q(".viewer-image");
      return {
        viewport:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,
        focus:a.dataset.wallItem||a.getAttribute("aria-label")||a.tagName, scrollX,scrollY,wallY:q(".wall")?.scrollTop,
        viewer:box(".viewer"),stage:box(".viewer-stage"),image:box(".viewer-image"),url:img?.getAttribute("src"),
        natural:img?[img.naturalWidth,img.naturalHeight]:null, idle:!!q(".viewer[data-idle]"),
        title:text(".viewer-title"), titleBox:box(".viewer-title"),head:box(".viewer-title-head"),
        suffix:text(".viewer-title-tail"),tail:box(".viewer-title-tail"),nav:box(".viewer-navigation"),
        end:box(".viewer-boundary"), boundary:text(".viewer-boundary"), counter:text("[data-viewer-index]"),
        zoom:text(".viewer-zoom output"),tip:text(".k-tip"),alert:text(".viewer-message[role=alert]"),
        inspector:box(".inspector[data-collapsed=false]"),drag:q(".viewer-bar")?.dataset.tauriDragRegion,
        disabledNext:q(".viewer-navigation button:last-of-type")?.disabled, controls:box(".viewer-zoom"),
        toolbar:box(".viewer-bar")
      };
    });
  }
  const captures=[];
  async function snap(id,{stroke=false,paused=false,photo=true,pointer=[170,315]}={}){
    if(pointer)await p.mouse.move(...pointer);
    if(stroke&&!paused)await stable(); else await settle();
    const record=await measure();
    if(stroke)record.palette=await palette();
    if(pointer)record.pointer=pointer;
    if(record.url&&!record.alert)assert(record.natural[0]>0,id);
    if(photo) {
      const buf=await p.screenshot({scale:"device",type:"png"});
      assert.equal(buf.readUInt32BE(16),record.viewport[0]*2);
      assert.equal(buf.readUInt32BE(20),record.viewport[1]*2);
      writeFileSync(join(folder,id+".png"),buf);
      record.png=hash(buf);
    }
    if(stroke)assert.deepEqual(await palette(),record.palette,id);
    record.id=id;
    captures.push(record);
    console.log(id,record.viewport.join("×"),record.zoom,record.counter,record.suffix,record.head?.[2],record.palette?.opacity);
    return record;
  }
  async function close(k="Escape"){
    await key(k);await first(".viewer").waitFor({state:"detached"});await settle();
    return p.evaluate(()=>document.activeElement.dataset.wallItem||document.activeElement.getAttribute("aria-label"));
  }
  return {first,key,button,frame,settle,resize,title,picture,counter,sub,library,p3,info,stable,palette,measure,captures,snap,close};
}
