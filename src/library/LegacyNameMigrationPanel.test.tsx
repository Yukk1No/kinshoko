import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { tipText } from "../test/tip";
import type { LegacyNameMigrationWorkspace } from "../bindings/LegacyNameMigrationWorkspace";
import { emit } from "@tauri-apps/api/event";
import { useState } from "react";
import { LegacyNameEntry, LegacyNameMigrationNotice, LegacyNameWizard } from "./LegacyNameMigrationPanel";

const view = (): LegacyNameMigrationWorkspace => ({
  libraries: ["a", "b"].map((id) => ({ library: { id, name: `旧库 ${id}`, root: `C:/${id}` }, unavailable: null })),
  plan: {
    revision: 7,
    groups: [
      {
        catalogId: "shared",
        namespace: "general",
        lang: "zh-CN",
        defaultName: "分缝发型",
        existingPreference: "自然分缝",
        affectedLibraries: ["a", "b"],
        sources: [
          { libraryId: "a", localTagId: "local-a", legacyName: "分发", currentName: "自然分缝" },
          { libraryId: "b", localTagId: "local-b", legacyName: "分开的头发", currentName: "自然分缝" },
        ],
      },
    ],
  },
});

/** 主窗口里的用法：一个按钮打开向导，关闭时丢弃草稿。 */
function Host() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        逐个确认
      </button>
      <LegacyNameWizard open={open} onOpenChange={setOpen} />
    </>
  );
}
const openWizard = async () => {
  fireEvent.click(screen.getByRole("button", { name: "逐个确认" }));
  return screen.findByRole("dialog", { name: "确认旧名称" });
};
const choose = (name: RegExp | string) => fireEvent.click(screen.getByRole("radio", { name }));
const next = () => fireEvent.click(screen.getByRole("button", { name: "下一个" }));
const confirmButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "确认名称" });

it("一步的布局：进度与已选同一行，警告在标签块里，离开只有右上角的关闭，上一个是次要按钮", async () => {
  fakeBackend.typed({ plan_legacy_names: view() });
  render(<Host />);
  const wizard = await openWizard();
  await within(wizard).findByRole("radio", { name: /保留为全局偏好「分开的头发」/ });

  const steps = within(wizard).getByText("1 / 1").closest(".k-steps-row") as HTMLElement;
  expect(within(steps).getByText("已选 0 项")).toBeTruthy();
  expect(within(steps).queryByText(/已选 0 \/ 1/)).toBeNull();

  const warning = within(wizard).getByText(/和你之前定的「自然分缝」不同/);
  const block = warning.closest(".k-object-summary") as HTMLElement;
  expect(within(block).getByText("分缝发型")).toBeTruthy();

  const footer = wizard.querySelector(".k-dialog-foot") as HTMLElement;
  expect(within(footer).queryByRole("button", { name: "取消" })).toBeNull();
  expect(within(wizard).getByRole("button", { name: "关闭" })).toBeTruthy();
  expect(within(footer).getByRole("button", { name: "上一个" }).classList.contains("is-quiet")).toBe(true);
  expect(within(footer).getByRole("button", { name: "下一个" }).className).toBe("k-btn");
});

it("shows one old name at a time with both old names and the existing preference, cancels without writing and previews the final display before confirming", async () => {
  const data = view();
  const writes: unknown[] = [];
  fakeBackend.typed({
    plan_legacy_names: data,
    preview_legacy_names: {
      revision: 7,
      outcomes: [{ catalogId: "shared", lang: "zh-CN", displayName: "核心预览结果", preferenceName: null }],
    },
    confirm_legacy_names: (args) => {
      writes.push(args);
      return { ...data, plan: { revision: 8, groups: [] } };
    },
  });
  render(<Host />);
  let wizard = await openWizard();
  await within(wizard).findByRole("radio", { name: /保留为全局偏好「分开的头发」/ });
  expect(within(wizard).getByText("1 / 1")).toBeTruthy();
  expect(within(wizard).getByRole("radio", { name: /保留为全局偏好「分发」/ })).toBeTruthy();
  expect(within(wizard).getByRole("radio", { name: /保留为全局偏好「自然分缝」.*之前定的/ })).toBeTruthy();
  // 不同旧叫法与已有叫法都是冲突，必须逐个决定。
  expect(within(wizard).getByRole<HTMLButtonElement>("button", { name: /剩下的都用默认/ }).disabled).toBe(true);
  choose(/跟随默认.*「分缝发型」/);
  expect(within(wizard).getByText(/会撤回你定的名称「自然分缝」/)).toBeTruthy();
  fireEvent.click(within(wizard).getByRole("button", { name: "关闭" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "确认旧名称" })).toBeNull());
  expect(writes).toHaveLength(0);

  wizard = await openWizard();
  await within(wizard).findByRole("radio", { name: /保留为全局偏好「分开的头发」/ });
  expect(within(wizard).getByRole<HTMLInputElement>("radio", { name: /跟随默认.*「分缝发型」/ }).checked).toBe(false);
  choose(/保留为全局偏好「分开的头发」/);
  next();
  const table = await within(wizard).findByRole("table", { name: "确认后的显示" });
  expect(within(table).getByText("核心预览结果")).toBeTruthy();
  // 标签列写标签名与语言，不写内部编号。
  expect(within(table).getByText("分缝发型（简体中文）")).toBeTruthy();
  expect(within(table).queryByText(/shared/)).toBeNull();
  await waitFor(() => expect(confirmButton().disabled).toBe(false));
  expect(confirmButton().className).toBe("k-btn is-primary");
  fireEvent.click(confirmButton());
  await within(wizard).findByText("旧名称已确认。");
  expect(writes).toEqual([
    {
      revision: 7,
      decisions: [
        {
          catalogId: "shared",
          lang: "zh-CN",
          resolution: { kind: "keepLegacy", libraryId: "b", localTagId: "local-b" },
        },
      ],
    },
  ]);
});

it("offers the wizard when opening an old library whose name has already adopted a global preference", async () => {
  let opened = false;
  fakeBackend.typed({ plan_legacy_names: () => view() });
  render(
    <LegacyNameMigrationNotice
      safe={true}
      enabled
      hidden={false}
      onOpen={() => {
        opened = true;
      }}
    />,
  );
  expect(await screen.findByText(/旧名称待确认/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "逐个确认" }));
  expect(opened).toBe(true);
});

it("counts pending old names in the settings entry", async () => {
  let opened = false;
  fakeBackend.typed({ plan_legacy_names: () => view() });
  render(
    <LegacyNameEntry
      onOpen={() => {
        opened = true;
      }}
    />,
  );
  expect(await screen.findByText("1 个旧名称待确认")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "逐个确认" }));
  expect(opened).toBe(true);
});

it("keeps the complete draft after a failed write and allows a single atomic retry", async () => {
  let fail = true;
  fakeBackend.typed({
    plan_legacy_names: () => view(),
    preview_legacy_names: {
      revision: 7,
      outcomes: [{ catalogId: "shared", lang: "zh-CN", displayName: "核心预览结果", preferenceName: null }],
    },
    confirm_legacy_names: () => {
      if (fail) throw { code: "message", message: "磁盘写入失败" };
      return { ...view(), plan: { revision: 8, groups: [] } };
    },
  });
  render(<Host />);
  const wizard = await openWizard();
  await within(wizard).findByRole("radio", { name: /保留为全局偏好「自然分缝」/ });
  choose(/保留为全局偏好「自然分缝」/);
  next();
  await waitFor(() => expect(confirmButton().disabled).toBe(false));
  fireEvent.click(confirmButton());
  expect((await within(wizard).findByRole("alert")).textContent).toContain("磁盘写入失败");
  fireEvent.click(within(wizard).getByRole("button", { name: "上一个" }));
  expect(within(wizard).getByRole<HTMLInputElement>("radio", { name: /保留为全局偏好「自然分缝」/ }).checked).toBe(
    true,
  );
  fail = false;
  next();
  await waitFor(() => expect(confirmButton().disabled).toBe(false));
  fireEvent.click(confirmButton());
  await within(wizard).findByText("旧名称已确认。");
});

it("clears migration data on a safe-mode change and discards a late plan", async () => {
  let finish: (value: ReturnType<typeof view>) => void = () => {};
  const pending = new Promise<ReturnType<typeof view>>((resolve) => {
    finish = resolve;
  });
  fakeBackend.typed({ plan_legacy_names: () => pending });
  render(<Host />);
  await openWizard();
  await act(async () => {
    await emit("safe-mode-setting", true);
    finish(view());
    await pending;
  });
  expect(screen.queryByText(/分开的头发/)).toBeNull();
  expect(screen.queryByRole("button", { name: "确认名称" })).toBeNull();
});

it("uses the default only for remaining unchosen names without conflicts, leaves conflicts to be decided one by one and pages the complete preview", async () => {
  const data = view();
  const base = data.plan.groups[0];
  data.plan.groups = Array.from({ length: 250 }, (_, index) => ({
    ...base,
    catalogId: `simple-${index}`,
    existingPreference: null,
    sources: [{ ...base.sources[0], localTagId: `local-${index}`, legacyName: `旧名称 ${index}` }],
  }));
  data.plan.groups.push({ ...base, catalogId: "with-preference", sources: [base.sources[0]] });
  data.plan.groups.push({ ...base, catalogId: "old-conflict", existingPreference: null });
  let saved: unknown;
  fakeBackend.typed({
    plan_legacy_names: data,
    preview_legacy_names: {
      revision: 7,
      outcomes: data.plan.groups.map((group, index) => ({
        catalogId: group.catalogId,
        lang: group.lang,
        displayName: `最终名称 ${index}`,
        preferenceName: null,
      })),
    },
    confirm_legacy_names: (args) => {
      saved = args;
      return { ...data, plan: { revision: 8, groups: [] } };
    },
  });
  render(<Host />);
  const wizard = await openWizard();
  const bulk = await within(wizard).findByRole("button", { name: "剩下的都用默认（250）" });
  // 名称沿用既定说法，悬停或聚焦时说明只含哪些项。
  expect(bulk.getAttribute("aria-description")).toBe("只含没设偏好、只有一个旧名的未选项");
  expect(await tipText(bulk)).toBe("只含没设偏好、只有一个旧名的未选项");
  fireEvent.click(bulk);
  // 跳到第一个还要决定的：已有叫法不同于旧名称。
  expect(within(wizard).getByText("已选 250 项")).toBeTruthy();
  expect(within(wizard).getByText("251 / 252")).toBeTruthy();
  expect(within(wizard).getByRole<HTMLInputElement>("radio", { name: /跟随默认.*「分缝发型」/ }).checked).toBe(false);
  expect(within(wizard).getByRole<HTMLButtonElement>("button", { name: /剩下的都用默认/ }).disabled).toBe(true);
  choose(/保留为全局偏好「自然分缝」/);
  next();
  expect(within(wizard).getByText("252 / 252")).toBeTruthy();
  // 没选完不能进入确认。
  next();
  expect(within(wizard).queryByRole("table", { name: "确认后的显示" })).toBeNull();
  choose(/保留为全局偏好「分发」/);
  next();
  const table = await within(wizard).findByRole("table", { name: "确认后的显示" });
  expect(within(table).getAllByRole("row")).toHaveLength(21);
  expect(within(wizard).queryByText("最终名称 250")).toBeNull();
  fireEvent.click(within(wizard).getByRole("button", { name: "下一页" }));
  expect(within(wizard).getByText("最终名称 20")).toBeTruthy();
  await waitFor(() => expect(confirmButton().disabled).toBe(false));
  fireEvent.click(confirmButton());
  await within(wizard).findByText("旧名称已确认。");
  expect(saved).toMatchObject({
    revision: 7,
    decisions: expect.arrayContaining([
      { catalogId: "simple-0", lang: "zh-CN", resolution: { kind: "followDefault" } },
      { catalogId: "with-preference", lang: "zh-CN", resolution: { kind: "keepPreference" } },
      {
        catalogId: "old-conflict",
        lang: "zh-CN",
        resolution: { kind: "keepLegacy", libraryId: "a", localTagId: "local-a" },
      },
    ]),
  });
});

it("requires the preview for the current choices and ignores an earlier preview after the choice changes", async () => {
  let reads = 0;
  const outcome = (name: string) => ({
    revision: 7,
    outcomes: [{ catalogId: "shared", lang: "zh-CN", displayName: name, preferenceName: null }],
  });
  let finish: (value: ReturnType<typeof outcome>) => void = () => {};
  const pending = new Promise<ReturnType<typeof outcome>>((resolve) => {
    finish = resolve;
  });
  const writes: unknown[] = [];
  fakeBackend.typed({
    plan_legacy_names: () => view(),
    preview_legacy_names: () => (++reads === 1 ? outcome("第一选择的预览") : pending),
    confirm_legacy_names: (args) => {
      writes.push(args);
      return { ...view(), plan: { revision: 8, groups: [] } };
    },
  });
  render(<Host />);
  const wizard = await openWizard();
  await within(wizard).findByRole("radio", { name: /保留为全局偏好「自然分缝」/ });
  choose(/保留为全局偏好「自然分缝」/);
  next();
  await within(wizard).findByText("第一选择的预览");
  fireEvent.click(within(wizard).getByRole("button", { name: "上一个" }));
  choose(/保留为全局偏好「分开的头发」/);
  next();
  expect(within(wizard).queryByText("第一选择的预览")).toBeNull();
  expect(confirmButton().disabled).toBe(true);
  fireEvent.click(confirmButton());
  expect(writes).toHaveLength(0);
  await act(async () => {
    finish(outcome("第二选择的预览"));
    await pending;
  });
  await within(wizard).findByText("第二选择的预览");
  fireEvent.click(confirmButton());
  await within(wizard).findByText("旧名称已确认。");
  expect(writes).toEqual([
    {
      revision: 7,
      decisions: [
        {
          catalogId: "shared",
          lang: "zh-CN",
          resolution: { kind: "keepLegacy", libraryId: "b", localTagId: "local-b" },
        },
      ],
    },
  ]);
});

it("coalesces a burst of vocabulary changes during automatic tagging into one plan in flight at a time and still shows the final state (#142)", async () => {
  // 自动打标每写一张图都发 vocabularyChanged；旧名称检查很重，不能一事件一请求地堆进后端阻塞线程池。
  let state = view();
  let inFlight = 0;
  let peak = 0;
  let calls = 0;
  fakeBackend.typed({
    plan_legacy_names: () => {
      calls++;
      inFlight++;
      peak = Math.max(peak, inFlight);
      // 后端按收到请求时的词表作答，慢于事件间隔。
      const answer = structuredClone(state);
      return new Promise((resolve) =>
        setTimeout(() => {
          inFlight--;
          resolve(answer);
        }, 25),
      );
    },
  });
  render(<LegacyNameMigrationNotice safe={true} enabled hidden={false} onOpen={() => {}} />);
  expect(await screen.findByText(/1 个旧名称待确认/)).toBeTruthy();
  calls = 0;
  // 事件间隔、作答与补读间隔都走假时钟：读几次只由这三个数决定，和机器快慢无关。
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const bursts = 50;
    for (let index = 0; index < bursts; index++) {
      // 最后一次写入后多出一个待确认的旧名称：最终显示要反映它。
      if (index === bursts - 1)
        state = {
          ...state,
          plan: { ...state.plan, groups: [...state.plan.groups, { ...state.plan.groups[0], catalogId: "later" }] },
        };
      await act(async () => {
        await emit("library-event", { kind: "vocabularyChanged", libraryId: "a" });
        await vi.advanceTimersByTimeAsync(10);
      });
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByText(/2 个旧名称待确认/)).toBeTruthy();
    expect(peak).toBe(1);
    // 第一个事件后 200 ms 补读，后端 25 ms 作答；作答后再隔 200 ms 补读下一次：200、425、650 ms 各一次。
    expect(calls).toBe(3);
    expect(inFlight).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

describe("登记的资料库变化时刷新旧名称提示（#426）", () => {
  const registration = (id: string, unavailable: unknown = null) => ({
    library: { id, name: id, root: `D:/${id}` },
    unavailable,
  });
  const changed = (revision: string, libraries: unknown[]) =>
    act(() => emit("workspace-changed", { revision, libraries }));

  function backend() {
    let pending = false,
      reads = 0;
    fakeBackend.typed({
      plan_legacy_names: () => {
        reads++;
        const answer = view();
        return pending ? answer : { ...answer, plan: { ...answer.plan, groups: [] } };
      },
    });
    return {
      setPending: (value: boolean) => {
        pending = value;
      },
      reads: () => reads,
    };
  }

  it("打开带旧名称的图库后出现提示，移除后消失", async () => {
    const { setPending, reads } = backend();
    render(<LegacyNameMigrationNotice safe={true} enabled hidden={false} onOpen={() => {}} />);
    await waitFor(() => expect(reads()).toBe(1));
    await changed("r1", [registration("a")]);

    setPending(true);
    await changed("r2", [registration("a"), registration("b")]);
    expect(await screen.findByText(/旧名称待确认/)).toBeTruthy();

    setPending(false);
    await changed("r3", [registration("a")]);
    await waitFor(() => expect(screen.queryByText(/旧名称待确认/)).toBeNull());
  });

  it("移动盘接回（可用状态变化）时也刷新", async () => {
    const { setPending, reads } = backend();
    render(<LegacyNameMigrationNotice safe={true} enabled hidden={false} onOpen={() => {}} />);
    await waitFor(() => expect(reads()).toBe(1));
    await changed("r1", [registration("a", { code: "unavailable" })]);

    setPending(true);
    await changed("r2", [registration("a")]);
    expect(await screen.findByText(/旧名称待确认/)).toBeTruthy();
  });

  it("只是修订前进、登记没变时不重读", async () => {
    const { reads } = backend();
    render(<LegacyNameMigrationNotice safe={true} enabled hidden={false} onOpen={() => {}} />);
    await waitFor(() => expect(reads()).toBe(1));
    await changed("r1", [registration("a")]);
    await new Promise((resolve) => setTimeout(resolve, 350));
    const settled = reads();

    await changed("r2", [registration("a")]);
    await changed("r3", [registration("a")]);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(reads()).toBe(settled);
  });
});
