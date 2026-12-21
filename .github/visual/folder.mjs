export default async function({go,before,page,sel,btn,by,wait,note,key,ev,snap,assert,calls}) {
 const inspect = async () => ev(()=>{
   const input=document.querySelector('input[role="combobox"][aria-label="查找文件夹"]');
   const area=input?document.getElementById(input.getAttribute("aria-controls")):document.querySelector('[role="menu"]');
   const row=input?document.getElementById(input.getAttribute("aria-activedescendant")):document.activeElement;
   const box=e=>e? [e.getBoundingClientRect().top,e.getBoundingClientRect().bottom].map(Math.round):null;
   const items=area?[...area.querySelectorAll('[role="option"],[role="menuitem"]')]:[];
   const visible=items.filter(node=>box(node)[0]>=Math.max(0,box(area)[0]) && box(node)[1]<=Math.min(innerHeight,box(area)[1])).length;
   return {y:scrollY,area:box(area),row:box(row),active:row?.textContent,count:items.length,visible,inside:area?.scrollTop,focus:document.activeElement.ariaLabel};
 });
 const open=async(w,h,n=31)=>{
  await go('folders='+n,w,h);
  const cards=sel('[role="option"][data-wall-item]');
  for(let i=0;i<3;i++)await cards.nth(i).click({modifiers:i?['Control']:[]});
  await wait(580);
  const put=btn(before?'移到文件夹':'加入文件夹');
  if(!n){assert.ok(await put.isDisabled());return}
  await put.click();await wait(540);
 };
 for(const [w,h] of [[1280,800],[640,480]]){
  await open(w,h);
  note({w,initial:await inspect()});await snap('open-'+w);
  await key('End');await wait(510);const end=await inspect();note({w,end});await snap('end-'+w);
  if(!before){assert.equal(end.y,0);assert.equal(end.active,'道具');assert.equal(end.count,34);assert.ok(end.row[0]>=end.area[0] && end.row[1]<=end.area[1]+1 && end.area[1]<=h);assert.ok(end.inside>0)}
  await key('Escape');await wait(320);const closed=await inspect();note({w,closed});assert.equal((await calls("edit","workspace_edit_sources")).length,0);
  if(!before)assert.equal(closed.focus,"加入文件夹");
 }
 if(before)return;
 for(const n of [0,1,21,97]){
  await open(640,480,n);
  if(n===0)continue;
  await key("End");await wait();
  const end=await inspect();note({n,end});assert.equal(end.y,0);assert.equal(end.count,n<3?n:n===21?22:100);
  assert.ok(end.row[1]<=end.area[1]+1 && end.area[1]<=480 && end.area[0]>=0);
  await key("Escape");
 }
 await open(1280,800);
 const input=by("combobox","查找文件夹");await input.fill("练习");await key("Enter");await wait();
 const after=await inspect();note({ambiguous:after});assert.equal(after.count,3);assert.equal((await calls("edit","workspace_edit_sources")).length,0);
 await snap('ambiguous');
 await key('End');await wait();note({selected:await inspect()});await snap('selected');await key('Enter');await wait(560);
 const writes=await calls('edit','workspace_edit_sources');note({writes,folders:await ev(()=>[...window.data.members.values()].slice(0,3).map(v=>[...v]))});
 assert.equal(writes.length,1);assert.deepEqual(writes[0].args.edits,[{kind:"addToFolder",folderId:"F53"}]);await snap('added');
}
