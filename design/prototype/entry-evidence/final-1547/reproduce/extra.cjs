module.exports = async ({ stage, page, btn, key, click, go, snap, set, assert, calls }) => {
  await go("empty");
  await click("从备份恢复");
  await click(stage==="after"?"导入 .ksk 文件":"导入图库文件");
  assert.equal((await calls("pick_backup_file")).length, 1);
  assert.equal((await calls("pick_share_package_path")).length, 1);
  await set({ hold: true });
  await click(stage==="after"?"打开 Kinshoko 图库":"打开图库");
  assert.equal(await page.locator(".welcome-choice:disabled").count(), 4);
  await page.evaluate(() => demo.release(null));
  await set({ hold: false });
  assert.deepEqual(await calls("register_library"), []);
  await click("新建图库");
  await page.locator(".create-library").waitFor();
  assert(await btn("新建图库").isDisabled());
  await click("返回");
  await btn(stage==="after"?"打开 Kinshoko 图库":"打开图库").waitFor();
  await set({ existing: true, folder: "D:\\参考" });
  await click(stage==="after"?"打开 Kinshoko 图库":"打开图库");
  await click("打开、新建或管理图库");
  await page.getByRole("menuitem", { name: /新建图库/ }).click();
  await page.getByRole("dialog", { name: "新建图库" }).waitFor();
  await key("Escape");
  await page.getByRole("dialog", { name: "新建图库" }).waitFor({ state: "hidden" });
  await click("导入文件夹");
  await click("取消");
  await click("导入图片");
  await click("取消");
  await click("导入");
  await page.getByRole("menuitem", { name: /^文件夹/ }).click();
  await click("取消");
  assert.deepEqual(await calls("start_import"), []);
  assert.deepEqual(await calls("create_library"), []);
  assert.deepEqual(await calls("register_library"), [{ root: "D:\\参考" }]);
  assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
  await require("./more.cjs")({ page, key, click, assert, calls });
  // These are the two other routes to the same register/create actions.
  const plus = async (name) => {
    await click("打开、新建或管理图库");
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await set({ folder: null });
  await plus("打开图库…");
  await plus("管理图库");
  await click("打开图库…");
  await click("新建图库…");
  await page.getByRole("dialog", { name: "新建图库" }).waitFor();
  await click("取消");
  assert.deepEqual(await calls("create_library"), []);
  assert.deepEqual(await calls("register_library"), [{ root: "D:\\参考" }]);
  await set({ folder: "E:\\参考" });
  await plus("打开图库…");
  await page.getByRole("button", { name: "展开参考", exact: true }).nth(1).waitFor();
  assert.deepEqual(await calls("register_library"), [{ root: "D:\\参考" }, { root: "E:\\参考" }]);
  assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
  await go("multi");
  await click("导入图片");
  const library = page.getByRole("combobox", { name: "放到图库" });
  await library.click();

  await snap("multi");
  await page.getByRole("option").last().click();
  await snap("selected");
  await library.hover();
  await page.locator(".k-tip").filter({ hasText: "E:" }).waitFor();
  await set({ failStart: true });
  await click("开始导入");
  await page
    .locator(".k-toast-title")
    .filter({ hasText: /无法开始导入/ })
    .first()
    .waitFor();
  await snap("failed-start");
  assert.equal(await library.getAttribute("data-value"), "L2");
  assert.deepEqual(await calls("remember_import_destination"), []);
  await set({ failStart: false });
  await click("开始导入");

  assert.deepEqual(
    (await calls("start_import")).map((x) => x.destination),
    [
      { libraryId: "L2", folderId: null },
      { libraryId: "L2", folderId: null },
    ],
  );
  await page.getByRole("dialog", { name: "导入图片" }).waitFor({ state: "hidden" });
  await click("取消导入");
  await page.evaluate(() => demo.finish(true));
  await page.locator(".k-toast-title").filter({ hasText: "导入已取消" }).first().waitFor();
  assert.deepEqual(await calls("cancel_import"), [{ libraryId: "L2", taskId: "T1" }]);
  assert.deepEqual(await calls("remember_import_destination"), [{ destination: { libraryId: "L2", folderId: null } }]);
  assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
};
