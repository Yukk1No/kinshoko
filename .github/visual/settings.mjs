export default async function({page,go,sel,btn,by,key,ev,note,before,snap,assert,wait}){
  for(const [w,h] of [[1280,800],[640,480]]){
    await go('',w,h);await btn('设置').click();await wait();
    const tab=t=>by('tab',t);
    const boxes=async()=>ev(()=>Array.from(document.querySelectorAll('.k-set-tab,.k-settings-dialog .k-dialog-x')).map(el=>{const r=el.getBoundingClientRect(); return [el.innerText||el.ariaLabel,r.x+r.width/2,r.y+r.height/2]}));
    await tab('备份').click();await wait(705);const a=await boxes();await snap('backup-'+w);
    await tab('快捷键').click();await wait(705);const b=await boxes();await snap('keys-'+w);
    const center=a.find(t=>t[0]==='标签');await page.mouse.click(center[1],center[2]);await wait(610);
    const active=await sel('.k-set-tab[aria-selected=true]').innerText();
    const delta=Math.max(...a.map((t,i)=>Math.hypot(t[1]-b[i][1],t[2]-b[i][2])));
    note({w,a,b,active,delta});if(!before){assert.ok(delta<=1);assert.equal(active,'标签')}
    await tab('诊断').click();await wait(580);
    await sel('.k-set-main').evaluate(el=>el.scrollTop=el.scrollHeight);await wait();
    const controls=await ev(()=>{const s=document.querySelector('.k-set-main');const close=document.querySelector('.k-settings-dialog .k-dialog-x').getBoundingClientRect();const rect=s.getBoundingClientRect();return {y:scrollY,width:[s.scrollWidth,s.clientWidth],overlap:[...s.querySelectorAll('button')].filter(b=>{let r=b.getBoundingClientRect();return r.width>0 && r.x<close.right &&r.right>close.x&&r.y<close.bottom&&r.bottom>Math.max(rect.y,close.y)}).map(b=>b.innerText),gap:s.scrollHeight-s.clientHeight-s.scrollTop}});
    note(controls);await snap('diag-'+w);if(!before){assert.equal(controls.width[0],controls.width[1]);assert.equal(controls.y,0);assert.equal(controls.overlap.length,0);assert.ok(controls.gap<1)}
  }
}
