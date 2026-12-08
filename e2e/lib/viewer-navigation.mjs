export async function viewerNavigation({ session, wd, until, assert, elementKey }) {
  await session.click(await session.find("//button[@aria-label='关闭设置']"));
  await until("设置已关闭", () => session.exec("return !document.querySelector('.k-settings-dialog');"));
  await wd("POST", `${session.base}/window/rect`, { width: 872, height: 800 });
  const middleCard = await session.waitFor("中间一张参考图", "(//*[@data-wall-item and @data-id])[2]");
  await wd("POST", `${session.base}/actions`, {
    actions: [
      {
        type: "pointer",
        id: "viewer-mouse",
        parameters: { pointerType: "mouse" },
        actions: [
          { type: "pointerMove", origin: { [elementKey]: middleCard }, x: 0, y: 0, duration: 0 },
          { type: "pointerDown", button: 0 },
          { type: "pointerUp", button: 0 },
          { type: "pointerDown", button: 0 },
          { type: "pointerUp", button: 0 },
        ],
      },
    ],
  });
  await session.waitFor("查看第二张参考图", "//*[@class='viewer-index' and normalize-space()='2 / 3']");
  const detailsOpen = "return document.querySelector('aside.inspector')?.dataset.collapsed === 'false'";
  if (!(await session.exec(detailsOpen))) {
    await session.click(await session.find("//header[contains(@class,'topbar')]//button[@aria-label='显示详情']"));
  }
  await until("详情浮出且动画结束", () =>
    session.exec(`const pane = document.querySelector('aside.inspector[data-float][data-collapsed=false]');
      return !!pane && !pane.getAnimations().some(a => a.playState === 'running') &&
        !document.querySelector('.viewer[data-flight]');`),
  );
  const navigation = await session.exec(`return ['上一张', '下一张'].map(label => {
    const button = document.querySelector('.viewer-bar button[aria-label="' + label + '"]');
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return { label, clickable: !button.disabled && button.contains(hit), hit: hit?.closest('aside')?.className };
  });`);
  assert(
    navigation.every((button) => button.clickable),
    `200% 窄窗口打开详情时可点击上一张和下一张：${JSON.stringify(navigation)}`,
  );
  await session.click(await session.find("//button[@aria-label='下一张']"));
  await session.waitFor("点击下一张后查看第三张参考图", "//*[@class='viewer-index' and normalize-space()='3 / 3']");
  assert(await session.exec(detailsOpen), "点击下一张后详情保持打开");
}
