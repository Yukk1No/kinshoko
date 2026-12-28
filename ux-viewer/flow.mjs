import {run} from './runtime.mjs';
import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
const [phase,group='all']=process.argv.slice(2);
assert(['before','after','probe'].includes(phase));
assert(['all','sub','library','capture','errors','extra'].includes(group));
const dir='ux-viewer/'+phase;
mkdirSync(dir,{recursive:true});
const results=[];
await run(async({page:p,open,controls,diagnostics})=>{
  const key=k=>p.keyboard.press(k);
  const button=name=>p.getByRole('button',{name,exact:true});
  const first=s=>p.locator(s).first();
  const image=async part=>{
    const item=first('.viewer:not([data-flight]) .viewer-image[src*="'+part+'"]');
    await item.waitFor();
    await item.evaluate(img=>img.decode());
  };
  const settle=async()=>{
    await p.evaluate(async()=>{
      const finite=document.getAnimations().filter(a=>a.playState==='running'&&a.playbackRate>0&&a.effect.getComputedTiming().endTime<1000);
      await Promise.allSettled(finite.map(a=>a.finished));
    });
  };
  const snap=async(id,save=true)=>{
    await settle();
    const data=await p.evaluate(()=>{
      const q=s=>document.querySelector(s);
      const box=s=>{const node=q(s);if(!node)return null;const {x,y,width,height}=node.getBoundingClientRect();return [x,y,width,height].map(Math.round)};
      const a=document.activeElement;
      const title=q('.viewer-title'),tail=q('.viewer-title-tail');
      const head=q('.viewer-title-head');
      return {viewport:[innerWidth,innerHeight],theme:document.documentElement.dataset.theme,
        focus:a.dataset.wallItem||a.getAttribute('aria-label')||a.tagName,
        wallY:q('.wall')?.scrollTop,view:box('.viewer'),stage:box('.viewer-stage'),
        title:title?.textContent,titleBox:box('.viewer-title'),head:head?[head.clientWidth,head.scrollWidth]:null,
        tail:tail?.textContent,tailBox:box('.viewer-title-tail'),navigation:box('.viewer-navigation'),
        counter:q('[data-viewer-index]')?.textContent,zoom:q('.viewer-zoom output')?.textContent,
        image:q('.viewer-image')?.getAttribute('src'),idle:q('.viewer')?.hasAttribute('data-idle'),
        inspector:box('.inspector[data-collapsed=false]'),menu:q('[role=menu]')?.innerText,
        alert:q('.viewer-message')?.innerText,tip:q('.k-tip')?.textContent};
    });
    if(save)await p.screenshot({path:dir+'/'+id+'.png',scale:'device'});
    results.push({id,...data});
    console.log(id,data.focus,data.counter,data.zoom,data.image,data.tail,data.titleBox);
    return data;
  };
  const start=async(...args)=>{await open(...args);await settle()};
  const close=async()=>{await key('Escape');await first('.viewer').waitFor({state:'detached'});await settle()};
  const sub=async(id='43',page=1)=>{
    await button('订阅').click();
    const cover=first('.pw-card[data-work="'+id+'"]');
    await cover.waitFor();await settle();await cover.dblclick();
    const tile=first('.is-tray-page[data-work="'+id+'"][data-page="'+page+'"]');
    await tile.waitFor();await settle();
    return tile;
  };
  const area=async (x=.6,y=.55)=>{
    const b=await first('.viewer-stage').boundingBox();
    await p.mouse.move(b.x+x*b.width,b.y+y*b.height);
  };
  const index=async n=>first('[data-viewer-index]').getByText(n,{exact:true});
  const waitIndex=async n=>p.locator('[data-viewer-index]').filter({hasText:n}).waitFor({state:'attached'});
  const size=async(width,height)=>{await p.setViewportSize({width,height});await settle()};
  const check=async(ord)=>{
    const path='/43/p'+ord+'/full';
    await waitIndex((ord+3)+' / 6');await image(path);
    assert((await first('.viewer-title').textContent()).endsWith('第 '+ord+' 页'));
  };
  const write=async name=>{
    const calls=await p.evaluate(()=>[...new Set(window.sample.calls.map(c=>c[0]))].sort());
    const summary={results:results.splice(0),calls,missing:[...diagnostics.missing],outside:[...diagnostics.outside],pageErrors:[...diagnostics.errors],consoleTypes:diagnostics.console.map(c=>c[0])};
    writeFileSync(dir+'/'+name+'.json',JSON.stringify(summary,null,2)+'\n');
    assert.deepEqual(summary.missing,[]);assert.deepEqual(summary.outside,[]);assert.deepEqual(summary.pageErrors,[]);
  };
  if(['all','sub'].includes(group)){
    await start('theme=dark',1040,680);
    const tile=await sub();
    await tile.hover();
    await snap('01-tray');
    await tile.dblclick();await check(2);
    const second=await snap('02-page');
    assert.equal(second.counter,'5 / 6');
    await first('.viewer-title').hover();await first('.k-tip').waitFor();
    const hint=await snap('03-title-tip');
    assert.equal(hint.tip,hint.title);
    await area();await p.mouse.wheel(0,-240);await first('.viewer-zoom output').filter({hasNotText:second.zoom}).waitFor();
    const zoom=await snap('04-wheel');assert(parseInt(zoom.zoom)>parseInt(second.zoom));
    await key('ArrowLeft');await check(1);
    const prev=await snap('05-previous');assert.equal(prev.zoom,second.zoom);
    await key('ArrowRight');await check(2);
    await area(.3,.45);
    await first('.viewer[data-idle]').waitFor();await snap('06-idle');
    await key('i');await first('.inspector[data-collapsed=false]').waitFor();await settle();
    await first('.insp-stroke').waitFor();await snap('07-details');
    await size(640,480);await snap('08-min-details');
    await key('i');await first('.inspector[data-collapsed=false]').waitFor({state:'hidden'});await settle();
    await snap('09-min');
    await key('ArrowRight');await check(3);await snap('10-last');
    await key('ArrowRight');await check(3);
    await size(1040,680);await snap('11-end');
    await close();
    const back=await snap('12-return');
    assert(back.focus.includes('43')&&back.focus.endsWith('p2'));
    await write('sub');
  }
  // OTHER
});
