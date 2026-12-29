module.exports = async ({stage,mode,page,go,btn,key,snap,expect,assert,check}) => {
  const states = [
    ["zh-small",    640, "zh", "light", "rest"],
    ["zh-open",     640, "zh", "dark",  "keyOpen"],
    ["en-new",      640, "en", "light", "keyCreate"],
    ["en-open",     640, "en", "dark",  "hoverOpen"],
    ["zh-large",   1280, "zh", "light", "hoverCreate"],
    ["zh-night",   1280, "zh", "dark",  "rest"],
    ["en-large",   1280, "en", "light", "rest"],
    ["en-night",   1280, "en", "dark",  "keyOpen"],
    ["zh-new",      640, "zh", "dark",  "keyCreate"],
    ["en-hover",   1280, "en", "dark",  "hoverCreate"],
  ];
  const revised=stage==="after";
  const prior=stage==="before";
  for(const [file,width,lang,theme,state] of states) {
    if(mode==="plus" && !["zh-new","en-hover"].includes(file))continue;
    if(mode==="trial" && !["en-new","zh-new"].includes(file))continue;
    const en=lang==="en";
    const labels=en
      ? ["New library",revised?"Open Kinshoko library":"Open library","Restore from backup",revised?"Import .ksk file":"Import library file"]
      : ["新建图库",revised?"打开 Kinshoko 图库":"打开图库","从备份恢复",revised?"导入 .ksk 文件":"导入图库文件"];
    const hints=en
      ? [prior?"Then import images or folders":"Import images or folders later",prior?"Choose an existing Kinshoko library folder":"","",""]
      : [prior?"建好后导入图片或文件夹":"建好后可导入图片或文件夹",prior?"选择已有的 Kinshoko 图库文件夹":"","",""];
    await page.setViewportSize({width, height:width===640 ? 480:800});
    await go("theme="+theme+"&lang="+lang);
    await btn(labels[0]).waitFor();
    await page.evaluate(()=>document.fonts.ready);
    const rows=page.locator(".welcome-choice");
    await expect(rows).toHaveCount(4);
    const tip=page.locator(".k-tip");
    await expect(tip).toHaveCount(0);
    assert(!(await page.evaluate(()=>document.activeElement.matches(".welcome-choice"))));
    for(const [i,name] of labels.entries()) {
      const b=btn(name);
      await expect(b).toHaveCount(1);
      await expect(b).toHaveAccessibleName(name);
      await expect(b).toHaveAccessibleDescription(stage==="main"?"":hints[i]);
      assert.equal(await rows.nth(i).locator("b").innerText(),name);
      if(!prior) assert.equal(await b.innerText(),name);
    }
    const index=state.endsWith("Open")?1:0;
    const target=btn(labels[index]);
    if(state.startsWith("hover")) await target.hover();
    if(state.startsWith("key")){
      await btn(labels[1-index]).focus();
      await key(index===0?"Shift+Tab":"Tab");
      await expect(target).toBeFocused();
    }
    if(revised && state!=="rest" && index===0) {
      await expect(tip).toHaveText(hints[index]);
      const lines=await tip.evaluate(el=>{
        const iter=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        const rows=new Map(),r=document.createRange();
        while(iter.nextNode()) {
          const node=iter.currentNode;
          for(let i=0;i<node.length;i++){
            r.setStart(node,i);r.setEnd(node,i+1);
            const line=Math.round(r.getBoundingClientRect().top);
            rows.set(line,(rows.get(line)??"")+node.data[i]);
          }
        }
        return [...rows.values()].map(s=>s.trim()).filter(Boolean);
      });
      console.log("help",file,JSON.stringify(lines));
      assert.deepEqual(lines,[hints[index]]);
      assert(!(await page.locator("body").ariaSnapshot()).includes(hints[index]),"help exposed again as a separate text node");
      await expect(target).toHaveAccessibleName(labels[index]);
      await expect(target).toHaveAccessibleDescription(hints[index]);
    } else await expect(tip).toHaveCount(0);
    await snap(file,stage!=="main"||file==="zh-small"||file==="en-large");
    const geometry=await rows.evaluateAll(nodes=>{
      const bounds=n=>{const {x,y,width,height}=n.getBoundingClientRect();return [x,y,width,height].map(Math.round)};
      const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
      const tip=document.querySelector(".k-tip:not([data-ending-style])")?.getBoundingClientRect();
      const collisions=[];
      const rowData=nodes.map((n,i)=>{
        const text=n.querySelector("b");
        const r=document.createRange();r.selectNodeContents(text);
        const label=r.getBoundingClientRect();
        const arrow=n.lastElementChild;
        const tile=n.firstElementChild;
        if(tip) for(const [what,rect] of [["text",label],["arrow",arrow.getBoundingClientRect()],["icon",tile.getBoundingClientRect()]]){
          if(overlaps(tip,rect))collisions.push([i,what]);
        }
        const fits=n.getBoundingClientRect().bottom<=innerHeight && label.right<arrow.getBoundingClientRect().left &&
          label.height<27 && n.scrollWidth<=n.clientWidth && n.scrollHeight<=n.clientHeight;
        return {row:bounds(n),icon:bounds(tile),arrow:bounds(arrow),fits};
      });
      if(tip) {
        const first=nodes[0].getBoundingClientRect();
        if(tip.left<first.left || tip.right>first.right || tip.top<first.top || tip.bottom>first.bottom)collisions.push(["outside","first row"]);
        const h=document.querySelector(".welcome-head h1");
        const r=document.createRange(); r.selectNodeContents(h);
        if(overlaps(tip,r.getBoundingClientRect()))collisions.push(["heading","text"]);
      }
      return {rowData,tip:tip?[tip.x,tip.y,tip.width,tip.height].map(Math.round):null,collisions};
    });
    assert(geometry.rowData.every(r=>r.fits&&r.row[2]===460&&r.row[3]===64));
    console.log("geometry",file,JSON.stringify(geometry));
    if(mode!=="trial") assert.deepEqual(geometry.collisions, []);
    if(revised&&state!=="rest"&&index===0){
      if(state.startsWith("key")){
        await key("Escape");
        await expect(target).toBeFocused();
      }else await page.mouse.move(3,3);
      await expect(tip).toHaveCount(0);
    }
    await check();
  }
};
