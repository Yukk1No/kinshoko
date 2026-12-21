export default async function({go,before,page,btn,by,wait,key,sel,ev,note,snap,assert,calls}) {
 const pin=btn('钉住可见部分');
 const pins=()=>calls("pin_reference");
 for(const [w,h] of [[1280,800],[780,620],[640,480]]){
  await go("",w,h);
  await sel('[role="option"][data-wall-item]').nth(2).dblclick();await sel('.viewer-stage').waitFor();await wait(700);
  assert.equal(await pin.count(),0);
  const stage=sel('.viewer-stage');const v=await stage.boundingBox();
  const x=w===1280?790:v.x+v.width/2,y=w===1280?442:v.y+v.height/2;
  await page.mouse.move(x,y);await page.mouse.wheel(0,-560);await wait(810);
  const geom=await ev(()=>{const rect=sel=>document.querySelector(sel).getBoundingClientRect().toJSON();return {stage:rect('.viewer-stage'),image:rect('.viewer-image'),dock:rect('.viewer-dock .k-dock')}});
  const s=geom.stage,b=geom.image;
  const left=Math.max(0,Math.floor((s.x-b.x)*480/b.width)),right=Math.min(480,Math.ceil((s.right-b.x)*480/b.width)),top=Math.max(0,Math.floor((s.y-b.y)*600/b.height)),bottom=Math.min(600,Math.ceil((s.bottom-b.y)*600/b.height));
  const expected={x:left,y:top,width:right-left,height:bottom-top};
  note({w,...geom,expected});
  assert.ok(geom.dock.width<=s.width+1);
  await key("p");await wait();assert.equal((await pins())[0]?.args.crop,null);
  if(w===1280 && !before){await pin.hover();await wait(660)}
  await snap('zoom-'+w);
  if(w===1280){
   if(!before) {
    for(const k of ['h','g']){await key(k);await wait();assert.equal(await pin.count(),0);await key(k);await wait();assert.equal(await pin.count(),1)}
    await pin.click();await wait();
   }
   await btn("框选局部").click();await wait(160);assert.equal(await pin.count(),0);
   await page.mouse.move(s.x+1,s.y+1);await page.mouse.down();await page.mouse.move(s.right-1,s.bottom-1,{steps:3});await page.mouse.up();await wait();
   await snap('manual');await key("Enter");await wait();
  } else {
   if(w===780)await stage.click({button:"right",position:{x:s.width/2,y:s.height/2}});else await key('Shift+F10');
   await wait();await snap('menu-'+w);
   if(!before){await by("menuitem","钉住可见部分").click();await wait()}else await key("Escape");
  }
  const records=(await pins()).map(c=>c.args);note({w,records});
  if(!before)assert.deepEqual(records[1]?.crop,expected);
  if(w===1280)assert.ok(records.at(-1).crop.width>0);
 }
}
