export default async function ({sub,before,page,snap,btn,by,sel,wait,note,calls,assert,ev}) {
 const writes=async()=> (await calls("remember_pixiv_destination","subscription_set_bookmark","subscription_collect")).map(({command,args})=>({command,illustId:args.work?.id??args.illustId,private:args.private,selection:args.selection,destination:args.destination}));
 const clickAt=async(id,cls)=>{
  const card=sel('[data-work="'+id+'"]');await card.hover();
  const target=card.locator('xpath=following-sibling::button[contains(@class,"pw-'+cls+'")][1]');
  await target.hover();return target;
 };
 const choose=async()=>{
  const library=by("combobox","图库");await library.click();
  await page.getByRole("option",{name:/插画参考/}).first().click();
 };
 await sub('sub=1');
 const heart=await clickAt(510003,'heart');await wait(830);await snap('hover');
 note({hover:await heart.getAttribute("aria-label"),fill:await heart.locator("path").first().evaluate(p=>getComputedStyle(p).fill)});
 await heart.click();await wait();await choose();await snap('public');
 if(before)await btn('收进图库').click();
 else {
  await btn('在 pixiv 公开收藏并收图').waitFor();
  await btn("取消").click();await wait();assert.deepEqual(await writes(),[]);
  note({firstCancel:await writes()});
  await (await clickAt(510003,'arrow')).click();await wait();await choose();await snap('local');
  await btn('收进图库').click();
 }
 await wait();note({first:await writes()});if(!before)assert.deepEqual((await writes()).map(w=>w.command),['remember_pixiv_destination','subscription_collect']);
 await sub("sub=1&remember=1",640,480);
 await (await clickAt(510003,'heart')).click();await wait();await snap('remembered');
 if(!before){ await btn("取消").click();await wait();assert.deepEqual(await writes(),[]); }
 note({remembered:await writes()});
 if(before)return;
 await (await clickAt(510001,'arrow')).click();await wait();note({missing:await writes()});
 assert.equal((await writes())[0]?.selection?.kind,'missing');assert.equal((await writes()).length,1);
 await sub('sub=1&remember=1&unsealed=1');
 await (await clickAt(510004,'heart')).click();await wait();await snap("private");
 assert.deepEqual(await writes(),[]);await btn('在 pixiv 非公开收藏并收图').click();await wait();note({private:await writes()});
 assert.equal((await writes()).find(w=>w.command==='subscription_set_bookmark')?.private,true);
 await sub("sub=1&remember=1");
 await (await clickAt(510003,'heart')).click();await btn('在 pixiv 公开收藏并收图').click();await wait();note({public:await writes()});
 assert.equal((await writes()).find(w=>w.command==='subscription_set_bookmark')?.private,false);
 for(const mode of ['local','bookmark']){
  await sub('sub=1&remember=1&fail='+mode);
  await (await clickAt(510003,'heart')).click();await btn('在 pixiv 公开收藏并收图').click();await wait(900);
  await snap('failed-'+mode);
  note({mode,toast:await sel('.k-toast').first().evaluate(el=>[el.innerText,el.querySelector('button')?.outerHTML.slice(0,340),el.closest('[aria-hidden]')?.className])});
  const retry=sel('.k-toast-action').filter({hasText:mode==='local'?'重试收图':'重试 pixiv 收藏'}); await retry.hover();await retry.click();
  await btn(mode==='local'?'收进图库':'在 pixiv 公开收藏').click();await wait(550);
  const done=await writes();note({mode,done});
  assert.equal(done.filter(w=>w.command==='subscription_set_bookmark').length,mode==='local'?1:2);
  assert.equal(done.filter(w=>w.command==='subscription_collect').length,mode==='local'?2:1);
 }
}

