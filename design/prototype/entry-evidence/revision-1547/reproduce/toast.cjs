module.exports = async ({stage,page,go,btn,key,expect,assert,calls,snap,check}) => {
  await page.setViewportSize({width:640,height:480});
  for (const en of [true,false]) {
    await go(en?"lang=en&theme=light":"theme=dark");
    await btn(en?"New library":"新建图库").focus();
    await key("Tab");
    const title = en?(stage==="after"?"Open Kinshoko library":"Open library"):(stage==="after"?"打开 Kinshoko 图库":"打开图库");
    await expect(btn(title)).toBeFocused();
    await key("Enter");
    const toast=page.locator(".k-toast").filter({hasText:en?"no Kinshoko library":"这里没有 Kinshoko 图库"});
    await toast.waitFor();
    await expect(toast.locator(".k-toast-action")).toHaveText(en?"New library":"新建图库");
    await expect(btn(title)).toBeFocused();
    assert.deepEqual(await calls("register_library"),[{root:"D:\\素材"}]);
    await snap("wrong-en",en);
    const details=await toast.evaluate(el=>{
      const t=el.getBoundingClientRect();
      const close=el.querySelector(".k-toast-close").getBoundingClientRect();
      const visible=[...document.querySelectorAll(".welcome-choice b")].map(e=>{
        const r=document.createRange();r.selectNodeContents(e);
        const b=r.getBoundingClientRect();
        return {name:e.innerText,closeOverlap:b.left<close.right&&b.right>close.left&&b.top<close.bottom&&b.bottom>close.top,edge:Math.ceil(b.right),overlap:b.left<t.right&&b.right>t.left&&b.top<t.bottom&&b.bottom>t.top};
      });
      return {left:Math.floor(t.left),top:Math.floor(t.top),visible};
    });
    console.log("error overlay",JSON.stringify(details));
    if(stage==="after")assert(!details.visible.some(b=>b.overlap),"error covers action label");
    await key("F6"); await key("Tab"); await key("Tab");
    await expect(toast.getByRole("button",{name:en?"New library":"新建图库",exact:true})).toBeFocused();
    await check();
  }
};
