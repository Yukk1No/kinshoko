export default async function({sub,sel,ev,wait,before,snap,note,assert,key,btn}) {
  const hits=async (name,width)=>{
    const report=await ev(()=>{
      const buttons=[...document.querySelectorAll('.k-win-btn')].filter(el=>el.getBoundingClientRect().width>0&&!el.closest('[inert],[hidden]'));
      const band=document.querySelector('.pw-dragband').getBoundingClientRect();
      return {drag:!!document.elementFromPoint(band.x+band.width/2,band.y+22)?.closest('[data-tauri-drag-region]'),buttons:buttons.map(el=>{
        const r=el.getBoundingClientRect(), points=[];
        for(const dx of [0.15,0.5,0.85])for(const dy of [0.15,0.5,0.85])points.push(el.contains(document.elementFromPoint(r.x+dx*r.width,r.y+dy*r.height)));
        return {x:r.x,y:r.y,name:el.ariaLabel,hit:points.filter(Boolean).length};
      })};
    });
    note({name,width,...report});
    if(name==='later'||width===1280)await snap(name+'-'+width);
    assert.equal(report.buttons.length,3);
    if(!before){for(const button of report.buttons)assert.equal(button.hit,9);assert.ok(report.buttons[0].x>width-180)}
    if(!['viewer','detail'].includes(name))assert.equal(report.drag,true);
  };
  for(const [width,height] of [[1280,800],[640,480]]){
    for(const [name,q] of [['later',''],['pending','pending=1'],['expired','sub=1&expired=1'],['signed','sub=1']]){
      await sub(q,width,height);await hits(name,width);
      if(before&&name==='later')break;
    }
    if(before)continue;
    await btn('详情').click();await wait(650);await hits('detail',width);
    await key('i');await wait(620);
    await sel('.pw-wall [data-wall-item]').first().dblclick();await wait(690);
    await hits('viewer',width);
  }
}
