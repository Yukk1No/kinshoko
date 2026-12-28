import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PinMenu } from "../bindings/PinMenu";
import type { PinMenuOpen } from "../bindings/PinMenuOpen";
import type { PinNotice } from "../bindings/PinNotice";
import { i18n } from "../i18n/instance";

// 钉图的统一样式菜单（#102 T5，#106）。菜单窗口的放置与焦点在正式程序上核对；这里测菜单项与动作。
const ipc = vi.hoisted(() => ({
  first: null as PinMenuOpen | null,
  read: null as (() => Promise<PinMenuOpen | null>) | null,
  next: null as ((open: PinMenuOpen) => void) | null,
  shown: vi.fn((_generation: number) => Promise.resolve()),
  close: vi.fn((_generation: number) => Promise.resolve()),
  action: vi.fn((_pin: string, _action: string, _generation: number) => Promise.resolve(null as PinNotice | null)),
  notice: vi.fn((_pin: string, _text: string) => Promise.resolve()),
}));
vi.mock("../ipc", () => ({
  captureHistory: () => Promise.resolve([]),
  referenceGroup: () => Promise.reject(new Error("not used")),
  referenceGroups: () => Promise.resolve([]),
  desktopMenu: () => ipc.read?.() ?? Promise.resolve(ipc.first),
  onDesktopMenu: (handler: (open: PinMenuOpen) => void) => {
    ipc.next = handler;
    return Promise.resolve(() => {});
  },
  desktopMenuShown: ipc.shown,
  closeDesktopMenu: ipc.close,
  pinMenuAction: ipc.action,
  showPinNotice: ipc.notice,
}));

import { DesktopMenuView, menuAnchor, PinMenuItems } from "./PinMenu";
import { OPACITY_STEPS, opacityAt } from "./PinMenuSlot";
import { Menu } from "../ui/Menu";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  ipc.first = null;
  ipc.read = null;
  ipc.next = null;
});

const capture: PinMenu = {
  pin: "P1",
  capture: true,
  opacity: 70,
  locked: false,
  actualSize: false,
  veiled: false,
  copyBlocked: false,
  canCollect: true,
  confirmReveal: false,
};
const reference: PinMenu = {
  pin: "P2",
  capture: false,
  opacity: 100,
  locked: false,
  actualSize: true,
  veiled: true,
  copyBlocked: true,
  canCollect: false,
  confirmReveal: false,
};

function show(menu: PinMenu) {
  const act = vi.fn();
  render(
    <Menu.Root open>
      <Menu.Portal>
        <Menu.Positioner>
          <Menu.Popup aria-label="钉图菜单">
            <PinMenuItems menu={menu} act={act} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>,
  );
  const popup = screen.getByRole("menu", { name: "钉图菜单" });
  const rows = () =>
    [...popup.querySelectorAll('.k-item:is([role="menuitem"], [role="menuitemcheckbox"])')].map((r) => r.textContent);
  return { act, popup, rows };
}

describe("钉图菜单项", () => {
  it("截图钉图：列表从原始大小开始，关闭钉图单独在最后（没有“切换到”“移到参考组”，#596）", () => {
    const { rows, popup } = show(capture);
    expect(rows()).toEqual([
      "原始大小（100%）",
      "锁定位置与大小",
      "收藏到…",
      "复制",
      "在 Kinshoko 中打开",
      "整组移动Alt",
      "收起钉图",
      "关闭钉图Esc",
    ]);
    expect(within(popup).getAllByRole("separator")).toHaveLength(3);
  });

  it("翻转的图标与意思一致：水平翻转中线是竖的，垂直翻转中线是横的", () => {
    show(capture);
    const icon = (name: RegExp) => screen.getByRole("menuitem", { name }).querySelector("svg.lucide")?.classList;
    expect(icon(/水平翻转/)).toContain("lucide-triangles-centerline-dashed-vertical");
    expect(icon(/垂直翻转/)).toContain("lucide-triangles-centerline-dashed-horizontal");
  });

  it("资料库钉图：没有收藏；遮蔽时有“显示这张图”、复制不可用", () => {
    const { rows } = show(reference);
    expect(rows()).toEqual([
      "原始大小（100%）",
      "锁定位置与大小",
      "复制",
      "在 Kinshoko 中打开",
      "显示这张图（安全模式下已遮蔽）",
      "整组移动Alt",
      "收起钉图",
      "关闭钉图Esc",
    ]);
  });

  it("资料库钉图没有遮蔽时，中间那一段只有能用的“复制”（#289）", () => {
    const { rows, popup, act } = show({ ...reference, veiled: false, copyBlocked: false });
    expect(rows()).not.toContain("显示这张图（安全模式下已遮蔽）");
    expect(within(popup).getAllByRole("separator")).toHaveLength(3);
    const copy = screen.getByRole("menuitem", { name: "复制" });
    expect(copy.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(copy);
    expect(act).toHaveBeenCalledWith("copy");
  });

  it("被遮蔽的资料库钉图不能复制", () => {
    show(reference);
    const copy = screen.getByRole("menuitem", { name: "复制" });
    expect(copy.getAttribute("aria-disabled")).toBe("true");
    expect(copy.title).toBe("安全模式下不能复制这张图");
  });

  it.each([true, false])("安全模式禁止打开被遮蔽的资料库钉图，即使已显示（遮蔽：%s）", (veiled) => {
    const { act } = show({ ...reference, veiled });
    const open = screen.getByRole("menuitem", { name: "在 Kinshoko 中打开" });
    expect(open.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(open);
    expect(act).not.toHaveBeenCalled();
  });

  it.each([capture, { ...reference, veiled: false, copyBlocked: false }])(
    "能打开截图钉图和未封印的资料库钉图（$pin）",
    (menu) => {
      const { act } = show(menu);
      const open = screen.getByRole("menuitem", { name: "在 Kinshoko 中打开" });
      expect(open.getAttribute("aria-disabled")).toBeNull();
      fireEvent.click(open);
      expect(act).toHaveBeenCalledWith("openInKinshoko");
    },
  );

  it("只显示这张被安全模式遮蔽的钉图后，复制与打开仍不可用，原因合写成一行", () => {
    const revealed = { ...reference, veiled: false };
    const { act } = show(revealed);
    const copy = screen.getByRole("menuitem", { name: "复制" });
    expect(copy.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(copy);
    expect(act).not.toHaveBeenCalled();
    expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual(["安全模式下不能复制或打开这张图"]);
    expect(screen.queryByRole("menuitem", { name: /显示这张图/ })).toBeNull();
  });

  it("点了小圆锁：只问“显示这张图？”，显示即 reveal，取消只关菜单", () => {
    const dismiss = vi.fn();
    const act = vi.fn();
    render(
      <Menu.Root open>
        <Menu.Portal>
          <Menu.Positioner>
            <Menu.Popup aria-label="钉图菜单">
              <PinMenuItems menu={{ ...reference, confirmReveal: true }} act={act} dismiss={dismiss} />
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>,
    );
    expect(screen.getByText("显示这张图？")).toBeTruthy();
    expect(screen.getAllByRole("menuitem").map((r) => r.textContent)).toEqual(["显示", "取消"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "取消" }));
    expect(dismiss).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("menuitem", { name: "显示" }));
    expect(act).toHaveBeenCalledWith("reveal");
  });

  it("各项调用对应的动作", () => {
    const { act } = show(capture);
    const click = (name: RegExp | string) => fireEvent.click(screen.getByRole("menuitem", { name }));
    click(/水平翻转/);
    click(/垂直翻转/);
    click(/顺时针/);
    click(/逆时针/);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "40%" }));
    click("原始大小（100%）");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "锁定位置与大小" }));
    click("收藏到…");
    click("复制");
    click("在 Kinshoko 中打开");
    click(/整组移动/);
    click("收起钉图");
    click(/关闭钉图/);
    expect(act.mock.calls.map(([a]) => a)).toEqual([
      "flipH",
      "flipV",
      "rotateCw",
      "rotateCcw",
      "opacity:40",
      "actualSize",
      "lock",
      "collect",
      "copy",
      "openInKinshoko",
      "groupMove",
      "edgeHide",
      "close",
    ]);
  });

  it("锁定时与已是原始大小时，“原始大小”不可用；锁定项打勾", () => {
    show({ ...capture, locked: true });
    expect(screen.getByRole("menuitem", { name: "原始大小（100%）" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitemcheckbox", { name: "锁定位置与大小" }).getAttribute("aria-checked")).toBe("true");
    cleanup();
    show(reference);
    expect(screen.getByRole("menuitem", { name: "原始大小（100%）" }).getAttribute("aria-disabled")).toBe("true");
  });

  it("还没有图库时收藏不可用，并说明原因", () => {
    show({ ...capture, canCollect: false });
    const collect = screen.getByRole("menuitem", { name: "收藏到…" });
    expect(collect.getAttribute("aria-disabled")).toBe("true");
    // 名称保持短动作名，原因是悬停提示，也是读屏的描述。
    expect(collect.title).toBe("还没有图库");
    expect(screen.queryByRole("menuitem", { name: /还没有图库/ })).toBeNull();
  });

  it("锁定和其他行一样左边有图标，打勾时勾在行尾", () => {
    show({ ...capture, locked: true });
    const lock = screen.getByRole("menuitemcheckbox", { name: "锁定位置与大小", checked: true });
    expect(lock.querySelector(".k-item-ind > svg")).not.toBeNull();
    expect(lock.querySelector(".k-item-label ~ .k-item-check")).not.toBeNull();
  });

  it("钉图菜单里没有“切换到”“移到参考组”“加入参考组”（#596）", () => {
    show(reference);
    for (const name of [/切换到/, /移到参考组/, /加入参考组/]) {
      expect(screen.queryByRole("menuitem", { name })).toBeNull();
    }
  });
});

describe("顶部凹槽", () => {
  const cell = (percent: number) => screen.getByRole("menuitemradio", { name: `${percent}%` });
  const icon = (name: string) => screen.getByRole("menuitem", { name });
  const readout = () => document.querySelector(".pin-scale-read")!;
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

  it("四个图标只有图形，名称与快捷键给读屏；没有透明度子菜单", () => {
    const { popup } = show(capture);
    const keys = [...within(popup).getByRole("group", { name: "翻转与旋转" }).querySelectorAll('[role="menuitem"]')];
    expect(keys.map((key) => [key.getAttribute("aria-label"), key.getAttribute("aria-keyshortcuts")])).toEqual([
      ["水平翻转", "H"],
      ["垂直翻转", "V"],
      ["逆时针旋转 90°", "Shift+R"],
      ["顺时针旋转 90°", "R"],
    ]);
    expect(keys.map((key) => key.textContent)).toEqual(["", "", "", ""]);
    expect(popup.querySelector("[aria-haspopup]")).toBeNull();
  });

  it("十格从 10% 到 100%，当前一格选中；换一格读数跟着换，再点同一格不重复做", () => {
    const { act } = show(capture);
    expect(screen.getAllByRole("menuitemradio").map((item) => item.getAttribute("aria-label"))).toEqual(
      OPACITY_STEPS.map((step) => `${step}%`),
    );
    expect(cell(70).getAttribute("aria-checked")).toBe("true");
    expect(readout().textContent).toBe("70%");
    fireEvent.click(cell(40));
    fireEvent.click(cell(40));
    expect(act.mock.calls).toEqual([["opacity:40"]]);
    expect(cell(40).getAttribute("aria-checked")).toBe("true");
    expect(cell(70).getAttribute("aria-checked")).toBe("false");
    expect(readout().textContent).toBe("40%");
  });

  it("旧数据里不是整十的透明度：只有读数，没有选中的格子", () => {
    show({ ...capture, opacity: 75 });
    expect(readout().textContent).toBe("75%");
    expect(screen.queryByRole("menuitemradio", { checked: true })).toBeNull();
  });

  it("横向位置换算成一档，滑出两端停在 10% 或 100%", () => {
    const strip = { left: 100, width: 200 };
    expect([100, 119, 120, 239, 299, 300].map((x) => opacityAt(x, strip))).toEqual([10, 10, 20, 70, 100, 100]);
    expect([-50, 900].map((x) => opacityAt(x, strip))).toEqual([10, 100]);
    expect(opacityAt(100, { left: 100, width: 0 })).toBeNull();
  });

  it("按住左右滑动，经过哪格就是哪格；松开后只预览", () => {
    const { act } = show(capture);
    const strip = screen.getByRole("group", { name: "透明度" });
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 34 }));
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 30 });
    expect(act).not.toHaveBeenCalled();
    expect(readout().textContent).toBe("20%");
    expect(readout().hasAttribute("data-peek")).toBe(true);

    fireEvent.pointerDown(strip, { pointerId: 1, button: 0, clientX: 70 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 75 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 95 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 400 });
    fireEvent.pointerUp(strip, { pointerId: 1 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 30 });
    expect(act.mock.calls.map(([action]) => action)).toEqual(["opacity:40", "opacity:50", "opacity:100"]);
    fireEvent.pointerLeave(strip);
    expect(readout().textContent).toBe("100%");
  });

  it("一次滑动只量一次，换位置、缩放或开始下一次滑动才重读", () => {
    const { act } = show(capture);
    const strip = screen.getByRole("group", { name: "透明度" });
    const bounds = vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 34));
    const point = { pointerId: 7, button: 0, clientX: 90 };
    fireEvent.pointerDown(strip, point);
    for (let i = 0; i < 20; i++) fireEvent.pointerMove(strip, point);
    expect(bounds).toHaveBeenCalledOnce();
    bounds.mockReturnValue(new DOMRect(40, 0, 200, 34));
    fireEvent.resize(window);
    fireEvent.pointerMove(strip, point);
    expect(act).toHaveBeenLastCalledWith("opacity:30");
    bounds.mockReturnValue(new DOMRect(40, 0, 100, 34));
    vi.stubGlobal("devicePixelRatio", window.devicePixelRatio + 0.25);
    try {
      fireEvent.pointerMove(strip, point);
      expect(act).toHaveBeenLastCalledWith("opacity:60");
      fireEvent.pointerUp(strip, point);
      fireEvent.pointerDown(strip, point);
      expect(bounds).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("右键按在色阶上不改透明度", () => {
    const { act } = show(capture);
    const strip = screen.getByRole("group", { name: "透明度" });
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 200, height: 34 }));
    fireEvent.pointerDown(strip, { pointerId: 1, button: 2, clientX: 70 });
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 95 });
    expect(act).not.toHaveBeenCalled();
  });

  it("左右键在同一排里走，到头停住；回车与空格触发", () => {
    const { act: action } = show(capture);
    act(() => icon("水平翻转").focus());
    press("ArrowLeft");
    expect(document.activeElement).toBe(icon("水平翻转"));
    press("ArrowRight");
    press("ArrowRight");
    expect(document.activeElement).toBe(icon("逆时针旋转 90°"));
    press("Enter");
    press("ArrowRight");
    press("ArrowRight");
    expect(document.activeElement).toBe(icon("顺时针旋转 90°"));
    press(" ");
    expect(action.mock.calls.map(([a]) => a)).toEqual(["rotateCcw", "rotateCw"]);
  });

  it("上下键在图标、当前一格与列表之间换；走到的一格先预览，回车才改", () => {
    const { act: action } = show(capture);
    act(() => icon("水平翻转").focus());
    press("ArrowDown");
    expect(document.activeElement).toBe(cell(70));
    press("ArrowLeft");
    expect(document.activeElement).toBe(cell(60));
    expect(readout().textContent).toBe("60%");
    expect(action).not.toHaveBeenCalled();
    press("Enter");
    expect(action.mock.calls).toEqual([["opacity:60"]]);
    press("ArrowDown");
    expect(document.activeElement).toBe(icon("原始大小（100%）"));
    press("ArrowUp");
    expect(document.activeElement).toBe(cell(60));
    press("ArrowUp");
    expect(document.activeElement).toBe(icon("逆时针旋转 90°"));
    press("ArrowUp");
    expect(document.activeElement?.textContent).toBe("关闭钉图Esc");
  });

  it("第一行不能用时，上键照样回到色阶；不是整十时落在最近的一格", () => {
    show({ ...capture, locked: true, opacity: 34 });
    act(() => icon("原始大小（100%）").focus());
    press("ArrowUp");
    expect(document.activeElement).toBe(cell(30));
  });
});

describe("菜单窗口", () => {
  const open = (generation: number, menu: PinMenu = capture): PinMenuOpen => ({
    generation,
    menu,
    surface: { window: { x: -1920, y: 0, width: 1920, height: 1080 }, x: 300, y: 150 },
  });
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    });

  it("锚点按页面的缩放比例从物理像素换算成 CSS 像素", () => {
    expect(menuAnchor(open(1), 1.5)).toEqual({ x: 200, y: 100 });
    expect(menuAnchor(open(1), 1.25)).toEqual({ x: 240, y: 120 });
    expect(menuAnchor(open(1), 0)).toEqual({ x: 300, y: 150 });
  });

  it("窗口建好时取到待显示的菜单，画好后请应用壳显示窗口", async () => {
    ipc.first = open(3);
    render(<DesktopMenuView />);
    await settle();
    expect(await screen.findByRole("menu", { name: "钉图菜单" })).toBeTruthy();
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    });
    expect(ipc.shown).toHaveBeenCalledWith(3);
  });

  it("启动读取晚到时，不把已经关掉的旧菜单重新摆出来", async () => {
    let resolveRead!: (open: PinMenuOpen | null) => void;
    ipc.read = () =>
      new Promise((resolve) => {
        resolveRead = resolve;
      });
    render(<DesktopMenuView />);
    await settle();

    act(() => ipc.next!(open(8)));
    const menu = await screen.findByRole("menu", { name: "钉图菜单" });
    fireEvent.keyDown(menu, { key: "Escape" });
    await settle();
    expect(ipc.close).toHaveBeenCalledWith(8);
    expect(screen.queryByRole("menu", { name: "钉图菜单" })).toBeNull();

    act(() => resolveRead(open(7)));
    await settle();
    expect(screen.queryByRole("menu", { name: "钉图菜单" })).toBeNull();
  });

  it("选中列表里的一项：把动作连同这次菜单的编号交给应用壳，不再另外关闭", async () => {
    render(<DesktopMenuView />);
    await settle();
    act(() => ipc.next!(open(4)));
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制" }));
    await settle();
    expect(ipc.action).toHaveBeenCalledWith("P1", "copy", 4);
    expect(ipc.close).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu", { name: "钉图菜单" })).toBeNull();
  });

  it("顶部凹槽里的动作连着做，菜单一直开着；之后 Esc 照常关一次", async () => {
    render(<DesktopMenuView />);
    await settle();
    act(() => ipc.next!(open(12)));
    const flip = await screen.findByRole("menuitem", { name: "水平翻转" });
    fireEvent.click(flip);
    await settle();
    fireEvent.click(flip);
    await settle();
    fireEvent.click(screen.getByRole("menuitem", { name: "顺时针旋转 90°" }));
    await settle();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "40%" }));
    await settle();
    expect(ipc.action.mock.calls).toEqual([
      ["P1", "flipH", 12],
      ["P1", "flipH", 12],
      ["P1", "rotateCw", 12],
      ["P1", "opacity:40", 12],
    ]);
    expect(ipc.close).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("menu", { name: "钉图菜单" }), { key: "Escape" });
    await settle();
    expect(ipc.close.mock.calls).toEqual([[12]]);
    expect(screen.queryByRole("menu", { name: "钉图菜单" })).toBeNull();
  });

  it("透明度还在改时关菜单：先改完最后一档，再收起菜单窗口", async () => {
    render(<DesktopMenuView />);
    await settle();
    let finish!: (notice: PinNotice | null) => void;
    ipc.action.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    act(() => ipc.next!(open(13)));
    for (const name of ["60%", "50%", "40%"]) fireEvent.click(await screen.findByRole("menuitemradio", { name }));
    expect(ipc.action.mock.calls.map(([, action]) => action)).toEqual(["opacity:60"]);
    fireEvent.keyDown(screen.getByRole("menu", { name: "钉图菜单" }), { key: "Escape" });
    await settle();
    expect(screen.queryByRole("menu", { name: "钉图菜单" })).toBeNull();
    expect(ipc.close).not.toHaveBeenCalled();
    finish(null);
    await settle();
    expect(ipc.action.mock.calls.map(([, action]) => action)).toEqual(["opacity:60", "opacity:40"]);
    expect(ipc.close.mock.calls).toEqual([[13]]);
    expect(ipc.close.mock.invocationCallOrder[0]).toBeGreaterThan(ipc.action.mock.invocationCallOrder[1]!);
  });

  it("指针从列表移进凹槽，列表里那一行不再高亮", async () => {
    render(<DesktopMenuView />);
    await settle();
    act(() => ipc.next!(open(14)));
    const row = await screen.findByRole("menuitem", { name: "原始大小（100%）" });
    fireEvent.pointerMove(row, { pointerType: "mouse" });
    expect(row.hasAttribute("data-k-hover")).toBe(true);
    fireEvent.pointerMove(screen.getByRole("menuitemradio", { name: "40%" }), { pointerType: "mouse" });
    expect(row.hasAttribute("data-k-hover")).toBe(false);
  });

  it("做完一项后按界面语言写好提示，交回钉图显示", async () => {
    render(<DesktopMenuView />);
    await settle();
    ipc.action.mockResolvedValueOnce({ kind: "copied" });
    act(() => ipc.next!(open(6)));
    fireEvent.click(await screen.findByRole("menuitem", { name: "复制" }));
    await settle();
    expect(ipc.notice).toHaveBeenCalledWith("P1", "已复制");

    await i18n.changeLanguage("en");
    try {
      ipc.action.mockResolvedValueOnce({ kind: "failed", error: { code: "pinLocked" } });
      act(() => ipc.next!(open(7)));
      fireEvent.click(await screen.findByRole("menuitem", { name: /Flip horizontally/ }));
      await settle();
      expect(ipc.notice).toHaveBeenLastCalledWith("P1", "The pin is locked");
    } finally {
      await i18n.changeLanguage("zh-CN");
    }
  });

  it("命令本身被拒时（#529）同样在钉图上说一句", async () => {
    render(<DesktopMenuView />);
    await settle();
    ipc.action.mockRejectedValueOnce({ code: "message", message: "做的线程出错" });
    act(() => ipc.next!(open(8)));
    fireEvent.click(await screen.findByRole("menuitem", { name: /水平翻转/ }));
    await settle();
    expect(ipc.notice).toHaveBeenCalledWith("P1", "做的线程出错");
  });

  it("Esc、点外部或窗口失去焦点都关闭菜单，同一次只关一回", async () => {
    render(<DesktopMenuView />);
    await settle();
    act(() => ipc.next!(open(5)));
    const menu = await screen.findByRole("menu", { name: "钉图菜单" });
    fireEvent.keyDown(menu, { key: "Escape" });
    await settle();
    expect(ipc.close).toHaveBeenCalledWith(5);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(ipc.close).toHaveBeenCalledTimes(1);

    act(() => ipc.next!(open(6)));
    await screen.findByRole("menu", { name: "钉图菜单" });
    fireEvent.pointerDown(document.querySelector(".desktop-menu-backdrop")!);
    await settle();
    expect(ipc.close).toHaveBeenLastCalledWith(6);

    act(() => ipc.next!(open(7)));
    await screen.findByRole("menu", { name: "钉图菜单" });
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(ipc.close).toHaveBeenLastCalledWith(7);
    expect(ipc.close).toHaveBeenCalledTimes(3);
  });

  it("又右键了别的钉图：换成新的菜单", async () => {
    render(<DesktopMenuView />);
    await settle();
    act(() => ipc.next!(open(8)));
    await screen.findByRole("menuitem", { name: "收藏到…" });
    act(() => ipc.next!(open(9, reference)));
    expect(await screen.findByRole("menuitem", { name: "显示这张图（安全模式下已遮蔽）" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: /关闭钉图/ }));
    expect(ipc.action).toHaveBeenCalledWith("P2", "close", 9);
  });
});
