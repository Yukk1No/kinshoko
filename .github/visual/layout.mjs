export default async function({go,before,page,sel,btn,wait,note,key,ev,snap,assert,calls}) {
 const positions=()=>ev(()=>window.deskSample.entries.map(e=>[e.imageId,e.pinned,e.placement]));
 const open=async (q='1',w=1280,h=800)=>{
  await go('desk='+q,w,h);
  await sel('[data-section=groups]').click();
  await wait(520);
 };
 for (const [w,h] of [[1280,800],[640,480],[1024,680]]) {
  const en=w===1024;
  await open('1'+(en?'&lang=en&dark=1':''),w,h);
  const trigger=btn(en?'Arrange pins':'排布钉图'),left=btn(en?'Align left':'靠左排'),right=btn(en?'Align right':'靠右排'),undo=btn(en?'Restore layout':'还原排布');
  await snap('active-'+w);
  assert.equal((await calls('preview_desk_layout','place_desk_layout')).length,0);
  assert.equal(await trigger.count(),before?0:1);
  if(before)continue;
  const initial=await positions();
  await trigger.click();await right.waitFor();
  await snap('initial-'+w);
  await right.hover();
  await snap('preview-'+w);
  const bounds=await ev(()=>{const rect=s=>document.querySelector(s)?.getBoundingClientRect().toJSON();return {menu:rect('.desk-layout'),preview:rect('.desk-screen'),page:document.body.scrollWidth}});
  note({w,bounds});
  assert.ok(bounds.menu.x>=0&&bounds.menu.right<=w&&bounds.menu.y>=0&&bounds.menu.bottom<=h&&bounds.page<=w&&bounds.preview.width>130);
  assert.equal((await calls('place_desk_layout')).length,0);
  assert.deepEqual(await positions(),initial);
  await key('Escape');await wait();
  assert.ok(await trigger.evaluate(e=>document.activeElement===e));
  assert.equal((await calls('place_desk_layout')).length,0);
  await trigger.click();await right.click();await undo.waitFor();await wait(520);
  const toRight=await positions();
  await undo.hover();await snap('undo-'+w);
  assert.ok(toRight.every(e=>e[2].x>=960));
  await left.click();await wait(680);
  const toLeft=await positions();assert.ok(toLeft.every(e=>e[2].x===18));
  await undo.click();await wait(520);
  const restored=await positions();
  note({w,initial,toRight,toLeft,restored,places:await calls('place_desk_layout')});
  assert.deepEqual(restored,initial);
  assert.equal(await undo.count(),0);
  assert.deepEqual((await calls('place_desk_layout')).map(e=>e.args.action),['right','left','restore']);
  if(w===1280){
   await right.click();await undo.waitFor();
   await ev(()=>window.deskSample.manual());await wait();
   assert.equal(await undo.count(),0);
   await ev(()=>window.deskSample.next={kind:'stale'});
   await left.click();await wait();
   await snap('stale');
   await ev(()=>window.deskSample.next={kind:'unconfirmed',positions:[1,3]});
   await left.click();await wait();
   await snap('unconfirmed');
   assert.match(await sel('body').innerText(),/请检查钉图/);
  }
 }
 for(const mode of ['closed','mixed','locked']){
  await open(mode,mode==='mixed'?640:1280,mode==='mixed'?480:800);
  const initial=await positions();
  if(mode==='locked'){
   if(!before)await btn('排布钉图').click();
   await snap('locked');
   assert.equal(await btn('靠左排').count(),0);
   assert.equal((await calls('place_desk_layout')).length,0);
   continue;
  }
  if(mode==='mixed')await btn('全部钉上').hover();
  await wait(470);await snap(mode);
  assert.equal((await calls('repin_all_group_members')).length,0);
  await btn('全部钉上').click();await wait(580);await snap('reopened-'+mode);
  const reopened=await positions();
  note({mode,initial,reopened,repin:await calls('repin_all_group_members')});
  assert.deepEqual(reopened,initial.map(([id,_,rect])=>[id,true,rect]));
  assert.equal((await calls('repin_all_group_members')).length,1);
 }
}
