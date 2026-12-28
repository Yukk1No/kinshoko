const assert = require("node:assert/strict");
module.exports = async ({ page, open, shot, $, btn, key, wait, info, focused, events }) => {
  const side = { x: 0, y: 0, width: 354, height: 800 };
  const menu = { x: 40, y: 0, width: 340, height: 560 };
  const row = (id) => $('[data-id="' + id + '"] button.desk-group-head');
  const tile = (id) => $('[data-member="' + id + '"] .desk-plate-body');
  const title = $(".desk-title");
  const older = $(".desk-group-older");
  const hoverOut = () => page.mouse.move(page.viewportSize().width - 10, 60);
  const calls = (name) => events.filter((e) => e.startsWith("info [desk] " + name + " "));
  const verify = (name, args) =>
    assert.deepEqual(
      JSON.parse(
        calls(name)
          .at(-1)
          .split(name + " ")[1],
      ),
      args,
    );
  const tabTo = async (selector, max = 20) => {
    for (let i = 0; i <= max; i++) {
      if (await page.evaluate((s) => document.activeElement.matches(s), selector)) {
        info("Tab", i, selector);
        return;
      }
      if (i < max) await key("Tab");
    }
    throw Error("focus " + JSON.stringify(await focused()) + " missed " + selector);
  };
  await open();
  await shot("01-desk");
  await title.click();
  await hoverOut();
  assert.equal(await row("dawn").getAttribute("aria-current"), "true");
  assert.equal(await older.getAttribute("aria-expanded"), "false");
  await shot("02-switch", menu);
  await row("dawn").click();
  assert.equal(calls("switch_reference_group").length, 0);
  await title.click();
  await older.click();
  await hoverOut();
  await shot("03-older", { ...menu, height: 680 });
  await row("fog").click();
  await tile("fog-1").waitFor();
  verify("switch_reference_group", { groupId: "fog" });
  await hoverOut();
  await shot("04-fog", side);
  await tile("fog-4").hover();
  await wait(750);
  await shot("05-drive", { ...side, width: 550 });
  await tile("fog-5").hover();
  await wait(720);
  await shot("06-missing", { ...side, width: 480 });
  await tile("fog-3").click();
  await $("[data-region=pinned] [data-member=fog-3]").waitFor();
  verify("show_group_member", { groupId: "fog", memberId: "fog-3" });
  await hoverOut();
  await shot("07-one", side);
  await $(".desk-repin-all").dblclick({ delay: 35 });
  await $(".k-toast-title").filter({ hasText: "有 2 张无法钉住" }).waitFor();
  assert.equal(calls("repin_all_group_members").length, 1);
  verify("repin_all_group_members", { groupId: "fog" });
  assert.equal(await $(".desk-tray li").count(), 2);
  await hoverOut();
  await shot("08-partial");
  await page.evaluate(() => window.reconnectDrive());
  await btn("重试").click();
  await $("[data-member=fog-4] img").waitFor();
  assert.equal(await $("[data-member=fog-5] .desk-picture.is-missing").count(), 1);
  assert.equal(calls("repin_all_group_members").length, 1);
  assert.equal(calls("show_group_member").length, 1);
  assert.equal(await $(".desk-tray li").count(), 2);
  await hoverOut();
  await shot("09-retry", side);
  await tile("fog-4").click();
  await $("[data-region=pinned] [data-member=fog-4]").waitFor();
  verify("show_group_member", { groupId: "fog", memberId: "fog-4" });
  assert.equal(await $(".desk-sheet li").count(), 5);
  await tile("fog-1").click();
  verify("show_group_member", { groupId: "fog", memberId: "fog-1" });
  await tile("fog-2").hover();
  await $("[data-member=fog-2] .is-remove").click();
  await tile("fog-2").waitFor({ state: "detached" });
  verify("remove_desk_group_member", { groupId: "fog", memberId: "fog-2" });
  await hoverOut();
  await shot("10-undo");
  await $('[aria-label="撤销"]').click();
  await tile("fog-2").waitFor();
  verify("undo_prune_unpinned", { token: "receipt" });
  assert.equal(await $(".desk-sheet li").count(), 5);
  assert.equal(await $(".desk-tray li").count(), 1);
  await shot("11-restored", side);
  await btn("新参考组").click();
  await row("dawn").waitFor();
  await hoverOut();
  await shot("12-home", side);
  await row("early").click();
  await tile("early-1").waitFor();
  verify("switch_reference_group", { groupId: "early" });
  await title.click();
  await hoverOut();
  await shot("13-current", menu);
  await key("Escape");
  await $(".desk-switcher").waitFor({ state: "detached" });
  await wait(160);
  info("Esc", JSON.stringify(await focused()));
  await key("Enter");
  await $(".desk-switcher").waitFor();
  await tabTo("[data-id=late] .desk-group-head");
  await shot("14-choice", menu);
  await key("Enter");
  await tile("late-1").waitFor();
  verify("switch_reference_group", { groupId: "late" });
  await shot("15-chosen", side);
  await open("normal", 640, 480, "dark");
  await shot("16-night");
  await title.click();
  await hoverOut();
  await shot("17-night-list");
  await older.click();
  await row("blank").scrollIntoViewIfNeeded();
  await hoverOut();
  await shot("18-night-older");
  await row("blank").click();
  await page.getByText("还没有参考图。", { exact: true }).waitFor();
  await shot("19-blank");
  await btn("新参考组").click();
  await row("still").waitFor();
  await hoverOut();
  await shot("20-night-home");
  await row("still").click();
  verify("switch_reference_group", { groupId: "still" });
  await tile("still-1").waitFor();
  await hoverOut();
  await shot("21-offdesk");
  await tabTo(".desk-repin-all");
  await key("Enter");
  await $(".desk-tray").waitFor({ state: "detached" });
  await shot("22-all");
  await open("empty", 640, 480);
  await shot("23-empty");
  await open("slow", 640, 480);
  await $(".desk-scroll[aria-busy=true]").waitFor();
  await shot("24-loading");
  await page.evaluate(() => window.releaseRead());
  await btn("重试").waitFor();
  await shot("25-error");
  await btn("重试").click();
  await tile("dawn-1").waitFor();
  await hoverOut();
  await shot("26-read");
  await $("button.desk-span").click();
  await $(".desk-back").waitFor();
  await shot("27-days");
  await key("Escape");
  await tile("dawn-1").waitFor();
  info("days Escape", JSON.stringify(await focused()));
  await open("crowded", 640, 480, "dark");
  await shot("28-dense");
  await $(".desk-scroll").hover();
  await page.mouse.wheel(0, 880);
  await hoverOut();
  await shot("29-dense-end");

  // Emulate one failed read while switching. The previous group must stay visible and selectable.
  await open("switch-error", 640, 480, "dark");
  // Hit-test before clicking. Don't let locator.click() scroll the app to find a point beside the toast.
  const point = async (button, label) => {
    await button.waitFor();
    await wait(450);
    const hit = await button.evaluate((button) => {
      const b = button.getBoundingClientRect();
      const x = Math.round(b.left + 21);
      const y = Math.round(b.top + b.height / 2);
      return { x, y, onButton: button.contains(document.elementFromPoint(x, y)) };
    });
    info("pointer", label, JSON.stringify(hit));
    assert(hit.onButton);
    await page.mouse.click(hit.x, hit.y);
  };
  const titleX = (await title.boundingBox()).x;
  await point(title, "title");
  await point(older, "older");
  await point(row("fog"), "fog");
  await $(".k-toast-title").filter({ hasText: "无法读写参考组" }).waitFor();
  await tile("dawn-1").waitFor();
  await hoverOut();
  await shot("30-switch-error");
  await point(title, "reopen");
  assert.equal(await row("dawn").getAttribute("aria-current"), "true");
  await point(older, "older again");
  await row("fog").waitFor();
  await shot("30b-error-open");
  await point(row("fog"), "fog again");
  await tile("fog-1").waitFor();
  verify("switch_reference_group", { groupId: "fog" });
  await hoverOut();
  await shot("31-switch-repeat");
  info("title x", titleX, "after reselect", (await title.boundingBox()).x);
  await point(title, "short name");
  assert.equal(await row("fog").getAttribute("aria-current"), "true");
  assert.equal(await $(".desk-group-older-count").innerText(), "3");
  await hoverOut();
  await shot("31b-current-fog");

  // The same rejected choice, this time in the list when nothing is on the desk.
  await open("home-error", 640, 480, "dark");
  await older.click();
  await row("fog").click();
  await $(".k-toast-title").filter({ hasText: "无法读写参考组" }).waitFor();
  assert.equal(await older.getAttribute("aria-expanded"), "true");
  await hoverOut();
  await shot("32-home-error");
  await row("fog").click();
  await tile("fog-1").waitFor();
  verify("switch_reference_group", { groupId: "fog" });

  // Let the previous member read complete after a new group has already been selected.
  await open("late-read", 640, 480);
  await $(".desk-scroll[aria-busy=true]").waitFor();
  await title.click();
  await row("late").click();
  await tile("late-1").waitFor();
  await page.evaluate(() => window.releaseRead());
  await hoverOut();
  await shot("33-late");
  verify("switch_reference_group", { groupId: "late" });
  assert(events.includes("info [desk] released previous read dawn"));
  assert.equal(await tile("dawn-1").count(), 0);
  assert.equal(await tile("late-1").count(), 1);
  assert.equal(await $(".k-toast-title").count(), 0);
};
