import assert from "node:assert/strict";
// 对比旧图与稳定帧相对于纸底的 RGB 差，匹配最接近的 60 Hz 帧。
// 这里只调浏览器现有的 CSS 过渡时间，不设置样式、不替换色卡内容或截图。
export async function seek({name,p,pointer,snap}){
  const frames=name==="07-details"?[4,7]:[5,3];
  for(const [i,count] of frames.entries()){
    const time=count*1000/60;
    const settings=await p.evaluate(async time=>{
      const a=window.examined;
      if(!a || a.transitionProperty!=="opacity")throw Error("没有可检查的原生过渡");
      await a.ready;
      const target=a.effect.target;
      if(!target.matches(".insp-stroke > canvas[data-on]"))throw Error("色卡已经切换");
      a.currentTime=time;
      return [a.effect.getTiming().duration,a.playState];
    },time);
    assert.deepEqual(settings,[200,"paused"]);
    const shot=await snap(name+"-"+(i?"after":"before"),{stroke:true,paused:true,pointer});
    assert(shot.palette.opacity>0&&shot.palette.opacity<1);
    shot.frame=count;
    shot.timeMs=time;
  }
  await p.evaluate(async()=>{
    const a=window.examined;
    a.play();
    await a.finished;
  });
}
