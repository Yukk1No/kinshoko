// Hover, then click at the actual position of the help, over the original button.
module.exports = async ({page,go,btn,key,expect,assert,calls,check}) => {
  for (const en of [false,true]) {
    await page.setViewportSize({width:640,height:480});
    await go(en?"theme=dark&lang=en":"theme=light");
    const start=btn(en?"New library":"新建图库");
    const hint=page.locator(".welcome-create-hint");
    await start.hover({position:{x:70,y:32}});
    await expect(hint).toBeVisible();
    await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.target?.matches(".k-tip")).map(a=>a.finished)));
    const pos=await hint.evaluate(el=>{
      const {x,y,width,height}=el.getBoundingClientRect();
      return {x:x+width/2,y:y+height/2};
    });
    await page.mouse.move(pos.x,pos.y);
    await expect(hint).toBeVisible();
    assert(await start.evaluate((el,{x,y})=>el.contains(document.elementFromPoint(x,y)),pos));
    await page.mouse.click(pos.x,pos.y);
    const form=page.locator(".create-library");
    await expect(form.locator("input")).toHaveValue(en?"My references":"我的参考");
    await form.locator(".create-library-path.is-set").waitFor();
    await expect(hint).toHaveCount(0);
    assert.deepEqual(await calls("create_library"),[]);
    assert.deepEqual(await calls("start_import"),[]);
    await btn(en?"Back":"返回").click();
    await start.waitFor();
    await expect(hint).toHaveCount(0);
    await check();
    console.log("pass-through",en?"en":"zh");
  }
};
