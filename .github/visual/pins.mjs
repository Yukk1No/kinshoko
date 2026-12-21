export default async function({go,before,page,sel,btn,by,wait,note,key,ev,snap,assert,calls}) {
 for (const [w,h] of [[1280,800],[640,480],[1024,680]]) {
  const en=w===1024;
  await go('desk=empty'+(en?'&lang=en&dark=1':''),w,h);
  await sel('[data-section=groups]').click();
  await snap('empty-'+w);
  const cards=sel('[role="option"][data-wall-item]');
  await cards.first().click();
  await cards.nth(2).click({modifiers:['Shift']});
  await wait(480);
  const pin=sel('.selbar-float [data-dock-id=pin] > button');
  if(!before)await pin.hover();
  await snap('select-'+w);
  const bounds=await ev(()=>{const rect=e=>e&&e.getBoundingClientRect().toJSON();return {focus:document.activeElement?.dataset.wallItem,bar:rect(document.querySelector('.selbar-float')),tip:rect(document.querySelector('.selbar-float .k-dock-tip')),last:rect(document.querySelector('[data-wall-item=img3]')),body:document.body.scrollWidth}});
  note({w,bounds});
  if(before)await key('p');
  else await pin.click();
  await wait(680);
  const data=await ev(()=>window.deskSample.entries.map(e=>e.imageId)),records=(await calls('pin_reference')).map(c=>c.args);
  note({w,data,records});
  assert.deepEqual(data,['img1','img2','img3']);
  assert.ok(records.every(r=>r.crop===null));
  if(w===1280) {
   const search=sel('input[placeholder="查找标签或文字"]');
   await search.fill('雨伞');
   await key('Enter');
   await wait(580);
   await snap('search');
   await sel('[data-wall-item=img7]').click();
   await key('p');
   await wait(720);
   await snap('four');
   const ids=await ev(()=>window.deskSample.entries.map(e=>e.imageId));
   note({ids,query:(await calls('workspace_browse')).at(-1).args.query});
   assert.deepEqual(ids,['img1','img2','img3','img7']);
  }
 }
}
