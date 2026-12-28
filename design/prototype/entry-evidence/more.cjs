module.exports = async ({ page, key, click, assert, calls }) => {
  const wall = page.locator(".wall:visible");
  const menu = async () => {
    await wall.click({ button: "right", position: { x: 35, y: 400 } });
  };
  const cancel = async () => {
    await click("取消");
    await page.getByRole("dialog", { name: "导入图片" }).waitFor({ state: "hidden" });
  };
  const fromMenu = async (name) => {
    await menu();
    await page.getByRole("menuitem", { name: "导入", exact: true }).click();
    await page.getByRole("menuitem", { name }).click();
    await cancel();
  };
  await fromMenu(/^图片( |$)/);
  await fromMenu(/^文件夹/);
  await menu();
  await page.getByRole("menuitem", { name: /从剪贴板导入/ }).click();
  await cancel();
  await key("Control+v");
  await cancel();
  assert.equal((await calls("stage_clipboard_import")).length, 2);
  await wall.evaluate((el) => {
    const dataTransfer = new DataTransfer();
    for (const n of ["A", "B", "C", "D"]) dataTransfer.items.add(new File(["demo"], n + ".png", { type: "image/png" }));
    for (const type of ["dragenter", "dragover", "drop"])
      el.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));
  });
  await cancel();
  assert.deepEqual(await calls("start_import"), []);
  assert.deepEqual(await calls("remember_import_destination"), []);
  assert.deepEqual(await page.evaluate(() => [...demo.missing]), []);
};
