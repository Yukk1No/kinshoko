const assert = require("node:assert/strict");
module.exports = async ({ page, open, shot, $, btn, key, wait, info, focused, events }) => {
  await open("recovery", 640, 480);
  const retry = btn("重试");
  const title = $(".desk-title");
  const current = $('[data-id="dawn"]');
  const readCount = (name) => events.filter((e) => e.startsWith("info [desk] " + name + " ")).length;
  await $(".reference-groups .k-retry").waitFor();
  assert.equal(readCount("reference_group"), 0);
  await shot("34-list-error");
  await retry.click();
  await $('[data-member="dawn-1"] .is-missing').waitFor();
  assert.equal(readCount("desk_reference_groups"), 2);
  assert.equal(await retry.count(), 1);
  assert.equal(await retry.evaluate((b) => !!b.closest(".desk-stick:not(.is-tray)")), true);
  await page.mouse.move(630, 60);
  await shot("35-pinned");
  await page.evaluate(() => window.reconnectDrive());
  await retry.click();
  await $('[data-member="dawn-1"] img').waitFor();
  await $('[data-member="dawn-4"] .is-missing').waitFor();
  assert.equal(readCount("reference_group"), 2);
  assert.equal(await retry.evaluate((b) => !!b.closest(".desk-stick.is-tray")), true);
  await page.mouse.move(630, 60);
  await shot("36-tray");
  // Use pointer coordinates for the popover and nested menus. Auto-scrolling an off-screen
  // ancestor to center the target can expose a collapsed inspector in this browser harness.
  async function point(target, action = "left") {
    await target.waitFor();
    await wait(360);
    const hit = await target.evaluate((node) => {
      const b = node.getBoundingClientRect();
      const x = Math.round(b.left + b.width / 2);
      const y = Math.round(b.top + b.height / 2);
      return { x, y, inside: node.contains(document.elementFromPoint(x, y)) };
    });
    assert(hit.inside, JSON.stringify(hit));
    if (action === "hover") await page.mouse.move(hit.x, hit.y);
    else await page.mouse.click(hit.x, hit.y, { button: action });
  }
  await point(title);
  const broken = $('[data-id="broken"]');
  await point(current.locator(".desk-group-head"), "hover");
  await page.mouse.wheel(0, 180);
  await wait(420);
  await page.mouse.move(630, 60);
  await shot("37-unreadable");
  assert.equal(await broken.locator("button.desk-group-head").count(), 0);
  await point(broken.locator(".desk-group-head"));
  assert.equal(readCount("switch_reference_group"), 0);
  await key("Escape");
  await $(".desk-switcher").waitFor({ state: "detached" });

  // Exercise all three menu paths to the day view without moving a single member.
  for (const entry of ["header", "row", "context"]) {
    if (entry === "header") await point($(".desk-more"));
    else {
      await point(title);
      await point(current.locator(".desk-group-head"), "hover");
      if (entry === "row") await point(current.locator(".desk-group-more"));
      else await point(current.locator(".desk-group-head"), "right");
    }
    const byDay = page.getByRole("menuitem", { name: "按天分开", exact: true });
    await byDay.waitFor();
    if (entry === "row") await shot("38-current-menu");
    info(entry, "title x", (await title.boundingBox()).x);
    await point(byDay);
    await $(".desk-back").waitFor();
    await wait(320);
    info(entry, "days", JSON.stringify(await focused()));
    if (entry === "header") await point($(".desk-back"));
    else await key("Escape");
    await $("button.desk-span").waitFor();
    await wait(350);
    info(entry, "returned", JSON.stringify(await focused()));
    assert(await $("button.desk-span").evaluate((button) => button === document.activeElement));
  }
  const reads = new Set(["desk_reference_groups", "reference_groups", "reference_group"]);
  const writes = events.filter((e) => e.startsWith("info [desk] ") && !reads.has(e.split(" ")[2]));
  info("unexpected writes", JSON.stringify(writes));
  assert.deepEqual(writes, []);
};
