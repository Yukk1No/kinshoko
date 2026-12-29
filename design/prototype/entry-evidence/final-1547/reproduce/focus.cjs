module.exports = async ({stage,page,go,btn,key,click,set,calls,snap,expect,assert,check}) => {
  const revised = stage === "after";
  const title = revised ? "打开 Kinshoko 图库" : "打开图库";
  const help = "建好后可导入图片或文件夹";
  const tip = page.locator(".k-tip").filter({hasText:help});
  const small = {width:640, height:480};
  await page.setViewportSize(small);
  await go("theme=dark");
  await expect(tip).toHaveCount(0);
  const tabbed = [];
  for (const sequence of Array.from({length:19},(_,i)=>i+1)) {
    await key("Tab");
    const hit = await page.evaluate(() => {
      const e=document.activeElement;
      return e.matches(".welcome-choice") ? e.querySelector("b").innerText : null;
    });
    if (hit) tabbed.push([sequence,hit]);
    if (revised && hit==="新建图库") await expect(tip).toHaveText(help);
    else await expect(tip).toHaveCount(0);
  }
  console.log("Tab",JSON.stringify(tabbed));
  assert.deepEqual(tabbed.slice(0,4).map(([,name])=>name),[
    "新建图库",title,"从备份恢复",revised?"导入 .ksk 文件":"导入图库文件",
  ]);
  assert.equal(tabbed[3][0]-tabbed[0][0],3);
  await check();
  await go("theme=light&waiting");
  const waiting = page.locator(".welcome-waiting");
  await expect(waiting).toContainText("磁盘已满");
  await btn(title).focus(); await key("Shift+Tab");
  await expect(btn("新建图库")).toBeFocused();
  if(revised) await expect(tip).toHaveText(help);
  await snap("waiting");
  if(revised){
    const overlaps = await page.evaluate(()=>{
      const t=document.querySelector(".welcome-create-hint").parentElement.getBoundingClientRect();
      const controls=document.querySelectorAll(".welcome-waiting button,.welcome-waiting .k-list-text,.welcome-choice b,.welcome-choice svg");
      return Array.from(controls).flatMap(e=>{
        const r=document.createRange();
        r.selectNodeContents(e);
        const b=e.matches("b")?r.getBoundingClientRect():e.getBoundingClientRect();
        if(b.left<t.right&&b.right>t.left&&b.top<t.bottom&&b.bottom>t.top)return [e.classList.value||e.tagName];
        return [];
      });
    });
    assert.deepEqual(overlaps,[],"hint blocks another action or recovery message");
    await key("Escape");
    await expect(tip).toHaveCount(0);
    await expect(btn("新建图库")).toBeFocused();
  }
  await check();
  await page.setViewportSize({width:1280,height:800});
  await go("theme=light");
  await set({existing:true,folder:"D:\\参考"});
  await click(title);
  await click("打开、新建或管理图库");
  await page.getByRole("menuitem",{name:"管理图库",exact:true}).click();
  await click("移除 参考");
  const done=btn("完成");
  if(await done.count()) await done.click();
  await expect(btn(title)).toBeEnabled();
  await expect(btn("新建图库")).toBeEnabled();
  await expect(tip).toHaveCount(0);
  await expect(btn("撤销")).toBeVisible();
  assert.deepEqual(await calls("unregister_library"),[{libraryId:"L1"}]);
  await page.mouse.move(3,3);
  await snap("removed");
  await click("撤销");
  await btn("导入图片").waitFor();
  assert.deepEqual(await calls("register_library"),[{root:"D:\\参考"},{root:"D:\\参考"}]);
  assert.deepEqual(await calls("create_library"),[]);
  assert.deepEqual(await calls("start_import"),[]);
  await check();
};
