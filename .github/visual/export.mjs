export default async function({go,sel,btn,by,txt,calls,assert,note,before,snap,wait,key}){
  for(const [w,h] of [[1280,800],[640,480]]){
    await go('',w,h);
    await txt("插画参考").first().click({button:"right"});
    await by("menuitem","导出图库…").click();
    const dialog=by("dialog","导出图库");await dialog.waitFor();await wait(450);
    const content=await dialog.innerText();note({w,content});
    if(!before) {assert.match(content,/如有安全模式隐藏的图片，也会导出/);assert.match(content,/不导出回收站里的图片/)}
    await snap('scope-'+w);
    await by('checkbox','备注').click();await by('checkbox','来源链接').click();
    await key('Escape');await wait(450);const writes=await calls('pick_share_export_path','export_share_package');note({writes});assert.equal(writes.length,0);
  }
}
