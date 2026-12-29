module.exports=async({page,go,btn,key,snap,assert,expect,check,stage})=>{
  const hits=[];
  for(const [id,en,width,waiting,hover] of [
    ["en-pane",true,640,false,false],
    ["zh-pane",false,640,false,false],
    ["zh-pane-waiting",false,640,true,true],
    ["en-pane-mid",true,768,false,false],
  ]){
    await page.setViewportSize({width,height:480});
    await go((en?"lang=en&theme=light":"lang=zh&theme=dark")+(waiting?"&waiting":""));
    const first=btn(en?"New library":"新建图库");
    await btn(en?"Reference groups":"参考组").click();
    await page.mouse.move(3,3);
    await page.locator(".side-sheet:visible").waitFor();
    await page.locator(".side-sheet .reference-groups:not([aria-busy=true])").first().waitFor();
    await expect(page.locator(".welcome-create-hint")).toHaveCount(0);
    if(waiting)await expect(page.locator(".welcome-waiting")).toContainText("磁盘已满");
    if(hover)await first.hover();
    else{
      await page.locator(".welcome-choice").nth(1).focus();
      await key("Shift+Tab");
      await expect(first).toBeFocused();
    }
    const help=page.locator(".welcome-create-hint");
    if(stage==="after")await expect(help).toBeVisible();
    await snap(id);
    const measurement=await first.evaluate(el=>{
      const txt=el.querySelector("b");
      const span=document.createRange();
      span.selectNodeContents(txt);
      const name=span.getBoundingClientRect();
      const hint=document.querySelector(".welcome-create-hint")?.parentElement.getBoundingClientRect();
      const arrow=el.lastElementChild.getBoundingClientRect();
      const {left,top,right,bottom,width}=el.getBoundingClientRect();
      const rect=e=>[e.left,e.top,e.width,e.height].map(Math.round);
      const intersection=b=>hint && b.left<hint.right&&b.right>hint.left&&b.bottom>hint.top&&b.top<hint.bottom;
      const covered=Array.from(document.querySelectorAll(".welcome-head h1,.welcome-choice b,.welcome-choice svg,.welcome-waiting button,.welcome-waiting .k-list-text")).flatMap(e=>{
        span.selectNodeContents(e);
        const b=e.matches("b,h1")?span.getBoundingClientRect():e.getBoundingClientRect();
        return intersection(b)?[[e.tagName,e.innerText,rect(b)]]:[];
      });
      const crossesBorder=hint && ((hint.top<top&&hint.bottom>top)||(hint.top<bottom&&hint.bottom>bottom));
      const collision=crossesBorder||covered.length>0 || (hint && (hint.left<0 || hint.right>innerWidth || hint.bottom>innerHeight || hint.top<0));
      return {row:[left,top,right,bottom,width],name:rect(name),tip:hint&&rect(hint),arrow:rect(arrow),covered,crossesBorder,collision};
    });
    console.log("pane",id,JSON.stringify(measurement));
    if(measurement.collision)hits.push(id);
    if(hover)await page.mouse.move(3,3);
    else await key("Escape");
    await expect(help).toHaveCount(0);
    if(!hover)await expect(first).toBeFocused();
    await check();
  }
  assert.deepEqual(hits,[],"help obscures the welcome title with the side pane open");
};
