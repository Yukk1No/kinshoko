const assert = require("node:assert/strict");
module.exports = async ({ page, stage, open, shot, $, key, wait, info, focused, events }) => {
  const popup = $(".desk-switcher"),
    older = $(".desk-group-older"),
    title = $(".desk-title");
  const row = (id) => $('[data-id="' + id + '"] button.desk-group-head');
  const problems = [];
  const inspect = async (x, y) =>
    page.evaluate(
      ({ x, y }) => {
        const menu = document.querySelector(".desk-switcher");
        const box = menu.getBoundingClientRect();
        const target = document.elementFromPoint(x, y);
        const foot = menu.querySelector(".desk-switcher-import").getBoundingClientRect();
        return {
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          side: menu.dataset.side,
          under: target.closest("button")?.className ?? target.className,
          inside: menu.contains(target),
          list: menu.querySelector(".desk-switcher-list").scrollTop,
          desk: document.querySelector(".reference-groups .desk-scroll").scrollTop,
          foot: foot.bottom,
        };
      },
      { x, y },
    );
  async function check(label, w, h, theme, scene = "normal") {
    await open(scene, w, h, theme);
    if (scene === "unregistered") await $(".library-start-content").waitFor();
    const writes = () =>
      events.filter((e) =>
        /^info \[desk\] (switch_reference_group|show_group_member|repin_all_group_members|remove_desk_group_member) /.test(
          e,
        ),
      ).length;
    const start = writes();
    await title.click();
    await wait(430);
    const b = await older.boundingBox();
    const x = Math.round(b.x + 21),
      y = Math.round(b.y + b.height / 2);
    await page.mouse.move(x, y);
    const initial = await inspect(x, y);
    info(label, "press", x, y, JSON.stringify(initial));
    assert(initial.inside);
    const clip = label === "day" ? { x: 0, y: 0, width: 384, height: 580 } : undefined;
    await shot(label + "-1", clip);
    await page.mouse.click(x, y);
    await row("fog").waitFor();
    await wait(420);
    const expanded = await inspect(x, y);
    info(label, "open", JSON.stringify(expanded));
    await shot(label + "-2", clip);
    await page.mouse.wheel(0, 230);
    await wait(450);
    const scrolled = await inspect(x, y);
    info(label, "wheel", JSON.stringify(scrolled));
    await shot(label + "-3", clip);
    if (!expanded.inside || initial.x !== expanded.x || initial.y !== expanded.y) problems.push(label + " moved");
    if (scrolled.desk !== initial.desk || scrolled.list <= expanded.list) problems.push(label + " wheel missed");
    assert(scrolled.foot <= h - 11);
    assert.equal(await older.getAttribute("aria-expanded"), "true");
    assert.equal(await row("dawn").getAttribute("aria-current"), "true");
    // Also check the last row can be reached. Esc returns to the switcher, then the title.
    await row("blank").click({ button: "right" });
    await $('[role="menu"]').first().waitFor();
    await key("Escape");
    await wait(360);
    assert(await popup.isVisible());
    await key("Escape");
    await popup.waitFor({ state: "detached" });
    await wait(150);
    info(label, "Esc", JSON.stringify(await focused()));
    assert(await title.evaluate((t) => document.activeElement === t));
    assert.equal(writes(), start);
    await key("Enter");
    await older.waitFor();
    await wait(380);
    assert.equal(await older.getAttribute("aria-expanded"), "false");
    for (let i = 0; i < 14 && !(await older.evaluate((b) => b === document.activeElement)); i++) await key("Tab");
    assert(await older.evaluate((b) => b === document.activeElement));
    await key("Space");
    await row("fog").waitFor();
    await key("Tab");
    await wait(420);
    info(label, "keyboard", JSON.stringify(await focused()));
    assert(await row("fog").evaluate((b) => b === document.activeElement));
    if (label === "night") await shot("night-4-key");
    await key("Enter");
    await $('[data-member="fog-1"]').waitFor();
    assert(
      events
        .filter((l) => l.includes("[desk] switch_reference_group"))
        .at(-1)
        .endsWith('{"groupId":"fog"}'),
    );
    assert.equal(writes(), start + 1);
    info(label, "selected", JSON.stringify(await focused()));
    if (scene === "unregistered") {
      await page.getByRole("button", { name: "新参考组", exact: true }).click();
      await $(".desk-scroll.is-home").waitFor();
      await older.click();
      await row("blank").scrollIntoViewIfNeeded();
      await shot("no-library-4-home");
      await row("blank").click();
      await page.getByText("还没有参考图。", { exact: true }).waitFor();
      assert(
        events
          .filter((l) => l.includes("[desk] switch_reference_group"))
          .at(-1)
          .endsWith('{"groupId":"blank"}'),
      );
      info(label, "picked from empty desk", JSON.stringify(await focused()));
    }
  }
  await check("night", 640, 480, "dark");
  await check("day", 1280, 800, "light");
  await check("short", 960, 500, "light");
  await check("no-library", 640, 480, "light", "unregistered");
  info("anchor failures", JSON.stringify(problems));
  if (process.argv.includes("--check") || stage === "after") assert.deepEqual(problems, []);
};
