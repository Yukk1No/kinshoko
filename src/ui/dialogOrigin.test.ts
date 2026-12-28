import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDialogOrigin, registerDialog } from "./dialogOrigin";

let uninstall: () => void;
let now = 0;

function place(el: HTMLElement, left: number, top: number, width: number, height: number) {
  el.getBoundingClientRect = () =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
  Object.defineProperty(el, "offsetWidth", { configurable: true, value: width });
  Object.defineProperty(el, "offsetHeight", { configurable: true, value: height });
}

function button(label: string, left: number, top: number) {
  const b = document.createElement("button");
  b.textContent = label;
  place(b, left, top, 20, 20);
  document.body.append(b);
  return b;
}

/** 对话框 400 × 300，居中在 (500, 400)：左上角 (300, 250)。 */
function dialog() {
  const d = document.createElement("div");
  d.className = "k-dialog";
  d.setAttribute("role", "dialog");
  place(d, 300, 250, 400, 300);
  return d;
}

// Simulate the shell's callback refs, including cleanup before the portal leaves.
function mount(...nodes: HTMLElement[]) {
  const popup = nodes.at(-1)!;
  const portal = popup.ownerDocument.createElement("div");
  portal.setAttribute("data-base-ui-portal", "");
  popup.before(portal);
  portal.append(...nodes);
  const registerCleanup = registerDialog(popup);
  return () => {
    registerCleanup?.();
    portal.remove();
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  uninstall = installDialogOrigin(window);
});
afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

it("点按钮打开的对话框从按钮中心长出来", async () => {
  const b = button("导入", 890, 10);
  b.click();
  const d = dialog();
  document.body.append(d);
  mount(d);
  await flush();
  expect(d.dataset.kFrom).toBe("trigger");
  // Popup centre is at 50vw, 50vh. Percentages follow its own size without reading layout.
  expect(d.style.transformOrigin).toBe("calc(50% + 900px - 50vw) calc(50% + 20px - 50vh)");
});

it("没点按钮（快捷键、自动弹出）打开的对话框保持从中间出现", async () => {
  const b = button("导入", 890, 10);
  b.click();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true }));
  const d = dialog();
  document.body.append(d);
  mount(d);
  await flush();
  expect(d.dataset.kFrom).toBeUndefined();
  expect(d.style.transformOrigin).toBe("");
});

it("隔久了只在焦点还停在按钮上时才认", async () => {
  const b = button("导入", 890, 10);
  const other = button("别的", 10, 10);
  b.focus();
  b.click();
  now += 5000;
  const held = dialog();
  document.body.append(held);
  mount(held);
  await flush();
  expect(held.dataset.kFrom).toBe("trigger");
  held.remove();

  b.click();
  other.focus();
  now += 5000;
  const stale = dialog();
  document.body.append(stale);
  mount(stale);
  await flush();
  expect(stale.dataset.kFrom).toBeUndefined();
});

it("点菜单项、菜单关上后焦点回到菜单按钮：之后的对话框从菜单按钮长出来", async () => {
  const trigger = button("导入", 890, 10);
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  const item = document.createElement("div");
  item.setAttribute("role", "menuitem");
  place(item, 700, 60, 200, 32);
  menu.append(item);
  document.body.append(menu);
  item.click();
  menu.remove();
  trigger.focus();
  now += 8000; // 选文件用了几秒
  const d = dialog();
  document.body.append(d);
  mount(d);
  await flush();
  expect(d.style.transformOrigin).toBe("calc(50% + 900px - 50vw) calc(50% + 20px - 50vh)");
});

it("关上时按按钮此刻的位置重新算", async () => {
  const b = button("导入", 890, 10);
  b.click();
  const d = dialog();
  document.body.append(d);
  mount(d);
  await flush();
  place(b, 90, 10, 20, 20);
  d.setAttribute("data-ending-style", "");
  await flush();
  expect(d.style.transformOrigin).toBe("calc(50% + 100px - 50vw) calc(50% + 20px - 50vh)");
});

it("按钮不在了就缩回打开时的位置", async () => {
  const b = button("导入", 890, 10);
  b.click();
  const d = dialog();
  document.body.append(d);
  mount(d);
  await flush();
  b.remove();
  d.setAttribute("data-ending-style", "");
  await flush();
  expect(d.style.transformOrigin).toBe("calc(50% + 900px - 50vw) calc(50% + 20px - 50vh)");
});

describe("一挂上就是打开的对话框（父组件按条件挂载）", () => {
  let frames: { el: Element; keyframes: Keyframe[]; duration: number; finish: () => void }[];
  beforeEach(() => {
    frames = [];
    for (const [name, value] of Object.entries({
      "--t": "200ms",
      "--t-fast": "120ms",
      "--t-slow": "320ms",
      "--t-pop": "220ms",
    }))
      document.documentElement.style.setProperty(name, value);
    HTMLElement.prototype.animate = function (this: Element, keyframes: Keyframe[], options: { duration: number }) {
      let finish = () => {};
      const finished = new Promise((resolve) => {
        finish = () => resolve(undefined);
      });
      frames.push({ el: this, keyframes, duration: options.duration, finish });
      return { finished } as unknown as Animation;
    } as unknown as typeof HTMLElement.prototype.animate;
  });
  afterEach(() => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
    document.documentElement.removeAttribute("style");
  });

  function backdrop() {
    const b = document.createElement("div");
    b.className = "k-backdrop";
    return b;
  }
  const ghosts = (selector: string) => document.querySelectorAll(`${selector}.is-k-ghost`);

  it.each([true, false])("按所在文档的秒值补进退场（按钮来源 %s）", async (trigger) => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const win = frame.contentWindow as Window & typeof globalThis;
    // 卸载副本由所在文档克隆，使用该窗口的原型。
    win.HTMLElement.prototype.animate = HTMLElement.prototype.animate;
    const doc = win.document;
    const stop = installDialogOrigin(win);
    try {
      doc.documentElement.style.cssText = "--t: .2s; --t-slow: .26s; --t-fast: .12s; --t-pop: .22s";
      if (trigger) {
        const b = button("导入", 890, 10);
        doc.body.append(b);
        b.click();
      }
      const d = dialog();
      const bg = backdrop();
      doc.body.append(bg, d);
      const unmount = mount(bg, d);
      await flush();
      expect(frames.map((f) => f.duration)).toEqual([200, trigger ? 260 : 220, 120]);
      unmount();
      bg.remove();
      d.remove();
      await flush();
      expect(frames.slice(3).map((f) => f.duration)).toEqual([200, trigger ? 260 : 220, trigger ? 260 : 120]);
      for (const f of frames) f.finish();
      await flush();
      expect(doc.querySelector(".is-k-ghost")).toBeNull();
    } finally {
      stop();
    }
  });

  it("减弱动效的零时长不补动画，也不留退场副本", async () => {
    document.documentElement.style.cssText = "--t: 0s; --t-slow: 0ms; --t-fast: 0s; --t-pop: 0ms";
    const d = dialog();
    const bg = backdrop();
    document.body.append(bg, d);
    const unmount = mount(bg, d);
    await flush();
    unmount();
    d.remove();
    bg.remove();
    await flush();
    expect(frames).toHaveLength(0);
    expect(document.querySelector(".is-k-ghost")).toBeNull();
  });

  it("遮罩跟着淡入，卸下后留一个副本淡出再拿掉", async () => {
    const root = document.createElement("div");
    root.append(backdrop(), dialog());
    document.body.append(root);
    const release = mount(...(Array.from(root.children) as HTMLElement[]));
    await flush();
    const dimIn = frames.find((f) => (f.el as HTMLElement).matches(".k-backdrop"));
    expect(dimIn?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);

    release();
    root.remove();
    await flush();
    expect(ghosts(".k-backdrop")).toHaveLength(1);
    const dimOut = frames.find((f) => (f.el as HTMLElement).matches(".k-backdrop.is-k-ghost"));
    expect(dimOut?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    // 副本不能挡住点击，也不让读屏读到。
    const ghost = ghosts(".k-backdrop")[0] as HTMLElement;
    expect(ghost.inert).toBe(true);
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    for (const f of frames) f.finish();
    await flush();
    expect(ghosts(".k-backdrop")).toHaveLength(0);
  });

  it("认不出按钮时从中间轻微放大出现，卸下时在中间缩小淡出", async () => {
    const d = dialog();
    document.body.append(d);
    const unmount = mount(d);
    await flush();
    expect(d.dataset.kFrom).toBeUndefined();
    expect(frames.find((f) => f.el === d)?.keyframes).toEqual([
      { transform: "scale(0.97)" },
      { transform: "scale(1)" },
    ]);

    unmount();
    d.remove();
    await flush();
    const ghost = ghosts(".k-dialog")[0] as HTMLElement;
    expect(ghost).toBeDefined();
    expect(ghost.style.transformOrigin).toBe("");
    expect(frames.find((f) => f.el === ghost)?.keyframes).toEqual([
      { transform: "scale(1)" },
      { transform: "scale(0.97)" },
    ]);
  });

  it("走了 Base UI 起止态的遮罩与对话框不再补动画", async () => {
    const b = backdrop();
    const d = dialog();
    b.setAttribute("data-starting-style", "");
    d.setAttribute("data-starting-style", "");
    document.body.append(b, d);
    const unmount = mount(b, d);
    await flush();
    expect(frames).toHaveLength(0);

    b.setAttribute("data-ending-style", "");
    d.setAttribute("data-ending-style", "");
    await flush();
    unmount();
    b.remove();
    d.remove();
    await flush();
    expect(frames).toHaveLength(0);
    expect(document.querySelectorAll(".is-k-ghost")).toHaveLength(0);
  });
});

it("墙卡批量增删不会触发弹窗查找", async () => {
  const card = document.createElement("div");
  const scan = vi.spyOn(card, "querySelectorAll");
  for (let i = 0; i < 100; i++) {
    document.body.append(card);
    card.remove();
  }
  await flush();
  expect(scan.mock.calls.length).toBe(0);
});

it("按钮从点击到挂载之间挪动，离开后用挂载时的中心", async () => {
  const b = button("导入", 90, 10);
  b.click();
  place(b, 890, 10, 20, 20);
  const d = dialog();
  document.body.append(d);
  mount(d);
  await flush();
  const start = d.style.transformOrigin;
  b.remove();
  d.setAttribute("data-ending-style", "");
  await flush();
  expect(d.style.transformOrigin).toBe(start);
});
