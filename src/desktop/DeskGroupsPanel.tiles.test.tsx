import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { tipText } from "../test/tip";
import {
  capture,
  changed,
  closed,
  desk,
  focused,
  ipc,
  lists,
  member,
  memberGroup,
  MISSING,
  press,
  pressed,
  SEALED,
  settle,
  setupPanel,
  show,
} from "./DeskGroupsPanel.fixtures";

// 参考组页上的一张：移出、钉住不在桌面上的，以及页面随之变样时焦点落在哪（#592）；裁切、封印与缺图。
vi.mock("../ipc", async () => (await import("./DeskGroupsPanel.fixtures")).ipcModule);
setupPanel();

/** 错误提示在原来那条退场时还被挡在无障碍树外，按按钮本身找。 */
const undoOnError = async () =>
  (await screen.findAllByRole("button", { name: "撤销", hidden: true })).find(
    (b) => b.getAttribute("data-type") === "error",
  )!;

describe("参考组页：移出一张", () => {
  it("移出一个成员不先确认，提示里能撤销；焦点落到同一块的下一张", async () => {
    desk.members = [member("m1"), member("m2"), member("m3")];
    await show();
    await pressed("移出 第 2 张（主库）");
    expect(ipc.removeMember).toHaveBeenCalledWith("g1", "m2");
    expect(screen.queryByRole("alertdialog")).toBeNull();

    desk.members = [member("m1"), member("m3")];
    await changed();
    await settle();
    expect(focused()).toBe("提到最前 第 2 张（主库）");

    await press(await screen.findByRole("button", { name: "撤销" }));
    expect(ipc.undoPrune).toHaveBeenCalledWith("t2");
  });

  it("移出最后一张，那组随之消失：焦点到页面里，不掉到 body", async () => {
    desk.members = [member("m1")];
    await show();
    await pressed("移出 第 1 张（主库）");
    await changed(lists({ onDesk: null, recent: [] }));
    await settle();
    expect(focused()).toBe("导入参考组包");
  });

  it("移出时那组已经不在桌面上：照样移出，不给撤销不了的“撤销”", async () => {
    ipc.removeMember.mockResolvedValueOnce(null);
    await show();
    await pressed("移出 第 1 张（主库）");
    expect(ipc.removeMember).toHaveBeenCalledWith("g1", "m1");
    expect(screen.queryByRole("button", { name: "撤销", hidden: true })).toBeNull();
  });

  it("接连移出两张：只留最近那次的“撤销”，撤销写不进时错误提示上能再撤销", async () => {
    desk.members = [member("m1"), member("m2")];
    await show();
    await pressed("移出 第 1 张（主库）");
    ipc.removeMember.mockResolvedValueOnce("t3");
    await pressed("移出 第 2 张（主库）");
    await waitFor(() => expect(screen.getAllByRole("button", { name: "撤销" })).toHaveLength(1));
    ipc.undoPrune.mockRejectedValueOnce({ code: "io", message: "写不进" });
    await press(screen.getByRole("button", { name: "撤销" }));
    const retry = await undoOnError();
    await act(async () => {
      retry.click();
    });
    expect(ipc.undoPrune).toHaveBeenCalledTimes(2);
    expect(ipc.undoPrune).toHaveBeenLastCalledWith("t3");
  });
});

it("撤销还没回来又移出一张：旧撤销失败只报错，新那张仍能撤销", async () => {
  desk.members = [member("m1"), member("m2")];
  await show();
  await pressed("移出 第 1 张（主库）");
  let fail!: (error: unknown) => void;
  ipc.undoPrune.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
  await press(await screen.findByRole("button", { name: "撤销" }));
  ipc.removeMember.mockResolvedValueOnce("t3");
  await pressed("移出 第 2 张（主库）");
  await act(async () => fail({ code: "io", message: "写不进" }));
  expect(ipc.forgetPrune).not.toHaveBeenCalledWith("t3");
  await press(screen.getByRole("button", { name: "撤销" }));
  expect(ipc.undoPrune).toHaveBeenLastCalledWith("t3");
});

describe("参考组页：钉住不在桌面上的一张", () => {
  it("焦点到不在桌面上的下一张；最后一张钉住、托盘消失时到桌面上那块的同一张", async () => {
    desk.members = [member("m1"), closed("m2"), closed("m3")];
    await show();
    await pressed("钉住 第 2 张（主库）");
    expect(ipc.repin).toHaveBeenCalledWith("g1", "m2");

    desk.members = [member("m1"), member("m2"), closed("m3")];
    await changed();
    await settle();
    expect(focused()).toBe("钉住 第 3 张（主库）");

    await pressed("钉住 第 3 张（主库）");
    desk.members = [member("m1"), member("m2"), member("m3")];
    await changed();
    await settle();
    expect(focused()).toBe("提到最前 第 3 张（主库）");
  });

  it("桌面上的那张提到最前：不挪焦点", async () => {
    desk.members = [member("m1"), member("m2")];
    await show();
    await pressed("提到最前 第 2 张（主库）");
    expect(ipc.repin).toHaveBeenCalledWith("g1", "m2");
    expect(focused()).toBe("提到最前 第 2 张（主库）");
  });
});

describe("参考组页：缩略图", () => {
  it("同一张图的两个局部各自显示，格子照选区的比例，点第二张只钉回第二个成员", async () => {
    desk.members = [0, 40].map((y, i) =>
      closed(`m${i + 1}`, { imageId: "same", crop: { x: 10, y, width: 80, height: 40 } }),
    );
    await show();
    const images = [...memberGroup().querySelectorAll("img")];
    expect(images.map((img) => img.style.getPropertyValue("object-view-box"))).toEqual([
      "xywh(10% 0% 80% 50%)",
      "xywh(10% 50% 80% 50%)",
    ]);
    expect(images[0]!.src).toEqual(images[1]!.src);
    const box = images[0]!.closest<HTMLElement>(".desk-plate")!.style;
    expect(Number.parseFloat(box.width) / Number.parseFloat(box.height)).toBeCloseTo(2, 1);
    await pressed("钉住 第 2 张（主库）");
    expect(ipc.repin).toHaveBeenCalledExactlyOnceWith("g1", "m2");
  });

  it("转过四分之一圈的图：格子换成转后的比例，图片自己的宽高对调", async () => {
    desk.members = [member("m1", { placement: { x: 0, y: 0, scale: 1, flipH: true, flipV: false, rotation: 1 } })];
    await show();
    const img = memberGroup().querySelector("img")!;
    expect(img.style.transform).toBe("translate(-50%, -50%) rotate(90deg) scale(-1, 1)");
    expect(img.style.width).toBe("125%");
    expect(img.style.height).toBe("80%");
  });

  it("封印的成员画小圆锁，找不到原图的画警示图标，都不出图", async () => {
    desk.members = [member("m1"), member("m2"), member("m3")];
    desk.states = { m2: SEALED, m3: MISSING };
    await show();
    const pictures = [...memberGroup().querySelectorAll(".desk-picture")];
    expect(
      pictures.map((el) => [
        el.querySelector("img") !== null,
        el.querySelector(".k-seal-lock") !== null,
        el.querySelector(".k-warn-icon") !== null,
      ]),
    ).toEqual([
      [true, false, false],
      [false, true, false],
      [false, false, true],
    ]);
  });
});

it("缺图的提示和读屏说明写明具体原因，仍能按原位置钉住", async () => {
  desk.members = [closed("m1")];
  desk.states = { m1: { kind: "unavailable", reason: { kind: "libraryMissing", root: "E:/art" } } };
  await show();
  const tile = screen.getByRole("button", { name: "钉住 第 1 张（主库）" });
  const reason = "E:/art 处没有这个图库（移动盘没接上，或图库换了位置）";
  expect(tile.getAttribute("aria-description")).toBe(reason);
  expect(await tipText(tile)).toContain(reason);
  await press(tile);
  expect(ipc.repin).toHaveBeenCalledExactlyOnceWith("g1", "m1");
});

it("逐张说明未打开、连接失败、图库记录删除、原图缺失和截图缺失", async () => {
  desk.members = [member("m1"), member("m2"), member("m3"), member("m4"), capture("m5"), member("m6")];
  desk.states = {
    m1: { kind: "unavailable", reason: { kind: "libraryNotRegistered" } },
    m2: { kind: "unavailable", reason: { kind: "libraryUnavailable", cause: { code: "outdatedLibrary" } } },
    m3: MISSING,
    m4: { kind: "unavailable", reason: { kind: "originalMissing" } },
    m5: { kind: "unavailable", reason: { kind: "captureMissing" } },
    m6: SEALED,
  };
  await show();
  expect(
    [...memberGroup().querySelectorAll(".desk-plate-body")].map((tile) => tile.getAttribute("aria-description")),
  ).toEqual([
    "本设备没有打开这个图库",
    "图库暂时无法连接：升级图库后即可查看图片",
    "参考图已从图库中删除",
    "原图文件缺失",
    "参考组里的截图文件缺失",
    null,
  ]);
});
