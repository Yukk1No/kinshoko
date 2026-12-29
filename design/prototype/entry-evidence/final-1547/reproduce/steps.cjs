module.exports = async ({ stage, page, btn, key, click, go, snap, set, assert, calls }) => {
  await go();
  await snap("desktop");
  await click("新建图库");
  await page.locator(".create-library-path.is-set").waitFor();
  await click("新建图库");
  await click("导入图片");
  await click("取消");
  assert.deepEqual(await calls("start_import"), []);
  assert.deepEqual(await calls("create_library"), [{ name: "我的参考", parent: "C:\\Users\\Demo\\Pictures" }]);
  assert.deepEqual(await calls("remember_new_library_parent"), []);
  assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
  await page.setViewportSize({ width: 640, height: 480 });
  await go("theme=dark");
  await btn(stage==="after"?"打开 Kinshoko 图库":"打开图库").focus();
  await key("Shift+Tab");
  assert(await btn("新建图库").evaluate((e) => document.activeElement === e));
  await snap("small");
  await key("Tab");
  await key("Enter");
  await page.locator(".k-toast-title").filter({ hasText: "这里没有" }).waitFor();
  await snap("wrong");
  await page.locator(".k-toast-action").click();
  await page.locator(".create-library-path.is-set").waitFor();
  await snap("form");
  await set({ folder: null });
  await click("更换存放位置");
  assert(await btn("更换存放位置").evaluate((e) => document.activeElement === e));
  await set({ fail: true, folder: "D:\\画稿\\项目资料\\春季新刊\\场景设定与配色\\日落时分的街景与人群" });
  await click("更换存放位置");
  await page.locator(".create-library input").fill("春季场景设计参考与配色方案");
  await click("新建图库");
  await page.locator(".create-library [role=alert]").waitFor();
  await snap("error");
  assert.deepEqual(await calls("remember_new_library_parent"), []);
  await set({ fail: false });
  await page.locator(".create-library input").fill("春日");
  await click("新建图库");
  await btn("导入").waitFor();
  await snap("empty");
  assert.equal((await calls("remember_new_library_parent")).length, 1);
  await click("导入");
  await page.getByRole("menuitem", { name: /^图片/ }).click();
  await btn("开始导入").waitFor();
  await snap("target");
  assert.equal(await page.getByRole("combobox", { name: "放到图库" }).getAttribute("data-value"), "L1");
  await key("Escape");
  await btn("开始导入").waitFor({ state: "hidden" });
  assert.deepEqual(await calls("start_import"), []);
  await page.locator('[role="dialog"]:not(.k-toast), [role="menu"]').first().waitFor({state:"detached"});
  await key("Control+o");
  await click("开始导入");
  await page.evaluate(() => demo.send("taskProgress", { progress: { done: 2, total: 4 } }));
  await btn("取消导入").waitFor();
  await snap("progress");
  assert.equal(await page.getByRole("progressbar", { name: "导入进度" }).getAttribute("aria-valuenow"), "2");
  await page.evaluate(() => demo.finish(false));
  await page.locator(".k-toast-title").filter({ hasText: /导入/ }).first().waitFor();
  await page.getByRole("img", { name: "参考图" }).first().waitFor();
  await page
    .locator(".k-toast")
    .filter({ hasText: /新增|已导入.*4/ })
    .first()
    .waitFor();
  await snap("done");
  assert.deepEqual(
    (await calls("start_import")).map((x) => x.destination),
    [{ libraryId: "L1", folderId: null }],
  );
  await click("打开");
  await page.getByText("范围：春日 / 全部图片", { exact: true }).waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("option", { name: "参考图" }).nth(3).waitFor();
  await snap("found");
  assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
  await page.getByRole("button", { name: /^未归类.*4/ }).click();
  await page.getByText("范围：春日 / 未归类", { exact: true }).waitFor();
  assert.equal(await page.getByRole("option", { name: "参考图" }).count(), 4);
};
