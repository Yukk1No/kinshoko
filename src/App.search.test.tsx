import { describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Candidate } from "./bindings/Candidate";
import type { ConditionTree } from "./bindings/ConditionTree";
import type { SearchInput } from "./bindings/SearchInput";
import { App } from "./App";
import {
  library,
  label,
  candidates,
  resolved,
  setShowApproxSource,
  clean,
  backend,
  LocalSearchFixture,
  sent,
  openLibrary,
} from "./App.fixtures";
import type { Args } from "./test/backend";
import { rejectStateListen } from "./test/rejectStateListen";
import { chooseOption } from "./test/select";
import { pushStateChanged } from "./test/stateChanged";
import "./test/settingsPanel";

describe("查找", () => {
  const box = () => screen.findByRole("combobox", { name: "查找参考图" });
  const lastInput = () => (sent("workspace_resolve").at(-1) as { input: SearchInput }).input;
  const lastQuery = () => (sent("workspace_browse").at(-1) as { query: { conditions: ConditionTree } }).query;

  it("条件解析期间保留旧墙但暂停操作和计数，失败后可重试", async () => {
    const read = Promise.withResolvers<ConditionTree>();
    let attempts = 0;
    backend(library, clean, {
      workspace_resolve: (args: Args) => (++attempts === 1 ? read.promise : resolved(args.input as SearchInput)),
    });
    render(<App />);
    const input = await box();
    const card = (await screen.findAllByRole("img"))[0];
    fireEvent.change(input, { target: { value: "某某" } });
    fireEvent.click(await screen.findByRole("option", { name: /作者：某某/ }));
    await waitFor(() => expect(attempts).toBe(1));
    const count = () => screen.getByRole("status", { name: "查找结果" }).textContent;
    expect(count()).toBe("…");
    expect(card.isConnected).toBe(true);
    expect(card.closest("[inert]")).toBeTruthy();
    expect(screen.getByRole("list", { name: "查找条件" }).textContent).not.toContain("已删除的标签");
    fireEvent.keyDown(card, { key: "a", ctrlKey: true });
    expect(sent("workspace_selection_freeze")).toHaveLength(0);
    await act(async () => read.reject({ code: "libraryMoveBusy" }));
    expect(card.closest("[inert]")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "重试" }));
    await waitFor(() => expect(count()).toBe("2 张"));
    expect(attempts).toBe(2);
    expect(lastQuery().conditions).toEqual(resolved(lastInput()));
    expect(screen.getAllByRole("img")[0].closest("[inert]")).toBeNull();
  });

  it("去掉第一项时，不拿旧的第一项判断后面的标签是否已删除", async () => {
    const read = Promise.withResolvers<ConditionTree>();
    let pause = false;
    backend(library, clean, {
      workspace_resolve: (args: Args) => (pause ? read.promise : resolved(args.input as SearchInput)),
    });
    render(<App />);
    const input = await box();
    fireEvent.change(input, { target: { value: "前一项" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(lastQuery().conditions.conditions).toHaveLength(1));
    fireEvent.change(input, { target: { value: "某某" } });
    fireEvent.click(await screen.findByRole("option", { name: /作者：某某/ }));
    await waitFor(() => expect(lastQuery().conditions.conditions).toHaveLength(2));
    pause = true;
    fireEvent.click(screen.getAllByRole("button", { name: "去掉这个条件" })[0]);
    await waitFor(() => expect(lastInput().conditions).toHaveLength(1));
    const chips = screen.getByRole("list", { name: "查找条件" });
    expect(chips.textContent).not.toContain("已删除的标签");
    await act(async () => read.resolve(resolved(lastInput())));
    expect(chips.textContent).toContain("作者：某某");
  });

  it("标签候选读取失败后仍能回车按文字查找", async () => {
    const read = Promise.withResolvers<Candidate[]>();
    backend(library, clean, { workspace_candidates: () => read.promise });
    render(<App />);
    const input = await box();
    fireEvent.change(input, { target: { value: "猫耳" } });
    await waitFor(() => expect(sent("workspace_candidates")).toHaveLength(1));
    await act(async () => read.reject({ code: "libraryMoveBusy" }));
    expect(screen.getByRole("option", { name: "查找“猫耳”" })).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent("workspace_resolve")).toHaveLength(1));
    expect(lastInput().conditions).toEqual([{ any: [{ kind: "text", text: "猫耳", dismissed: [] }], negate: false }]);
  });

  it("登记另一个图库保留全局条件，旧候选和旧条件树按代次重新解析", async () => {
    const other = { id: "L2", name: "私人收藏", root: "E:\\私人收藏" };
    let finishCandidates!: (value: Candidate[]) => void;
    let finishTree!: (value: ConditionTree) => void;
    const oldCandidates = new Promise<Candidate[]>((resolve) => {
      finishCandidates = resolve;
    });
    const oldTree = new Promise<ConditionTree>((resolve) => {
      finishTree = resolve;
    });
    let requests = 0;
    backend(library, clean, {
      registered_libraries: () => [library, other].map((library) => ({ library, unavailable: null })),
      workspace_resolve: () => oldTree,
      workspace_candidates: () => (requests++ === 0 ? oldCandidates : []),
    });
    render(<App />);
    const input = await box();
    fireEvent.change(input, { target: { value: "某" } });
    await waitFor(() => expect(sent("workspace_candidates")).toHaveLength(1));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent("workspace_resolve")).toHaveLength(1));
    await openLibrary();
    fireEvent.change(await box(), { target: { value: "某" } });
    await waitFor(() => expect(sent("workspace_candidates")).toHaveLength(2));
    await act(() => {
      finishCandidates(candidates);
      finishTree(
        resolved({
          conditions: [{ any: [{ kind: "text", text: "旧库条件", dismissed: [] }], negate: false }],
          exact: false,
        }),
      );
    });

    expect(within(screen.getByRole("listbox", { name: "查找参考图" })).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("list", { name: "查找条件" }).children).toHaveLength(1);
    expect(lastQuery().conditions.conditions).toHaveLength(1);
  });

  it("输入的词命中多个类别与别名时，下拉按类别与别名列出候选", async () => {
    backend(library);
    render(<App />);
    fireEvent.change(await box(), { target: { value: "某某" } });

    await waitFor(() =>
      expect(within(screen.getByRole("listbox", { name: "查找参考图" })).getAllByRole("option")).toHaveLength(4),
    );
    expect(
      within(screen.getByRole("listbox", { name: "查找参考图" }))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["查找“某某”", "角色：某某8", "作者：某某3", "蓝发别名 某某色1"]);
    expect(sent("workspace_candidates").at(-1)).toMatchObject({ text: "某某", lang: "zh-CN" });
  });

  it.each([
    ["鼠标", "原名"],
    ["键盘", "原名"],
    ["鼠标", "图库"],
    ["键盘", "图库"],
  ])("%s按%s选择同名同张数的作者，保留浏览范围和标签身份", async (method, detail) => {
    const authors = ["春", "秋"].map((season, index) => ({
      tag: label(season, "artist", "天三月"),
      via: null,
      count: 3,
      sourceNames: [detail === "原名" ? `天三月＠${season}` : "天三月"],
      libraryNames: [index === 0 ? "收藏" : "速写"],
    }));
    backend(library, clean, {
      workspace_candidates: () => authors,
      workspace_resolve: (args: Args) => {
        const term = (args.input as SearchInput).conditions[0]?.any[0];
        if (term?.kind !== "tag") return resolved(args.input as SearchInput);
        const tag = authors.find((a) => a.tag.id === term.id)?.tag;
        return { conditions: [{ negate: false, any: [{ kind: "tag", tag, similar: [] }] }] };
      },
    });
    render(<App />);
    const input = await box();
    fireEvent.change(input, { target: { value: "天三月" } });
    const options = await screen.findAllByRole("option", { name: /作者：天三月/ });
    expect(options).toHaveLength(2);
    options.forEach((row, index) => {
      const expected = detail === "原名" ? authors[index].sourceNames[0] : authors[index].libraryNames[0];
      expect(row.textContent).toBe(`作者：天三月${detail} ${expected}3`);
      expect(within(row).getByText("3")).toBeTruthy();
    });
    if (method === "鼠标") {
      fireEvent.click(options[0]);
    } else {
      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "Enter" });
    }
    const { tag } = authors[method === "鼠标" ? 0 : 1];
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        scope: { kind: "all" },
        conditions: { conditions: [{ negate: false, any: [{ kind: "tag", tag, similar: [] }] }] },
      }),
    );
  });

  it("原名相同或缺失时列出有图的图库，证据相同仍保留独立选项", async () => {
    backend(library, clean, {
      workspace_candidates: () =>
        [["收藏", "速写"], ["构图"], ["构图"]].map((libraryNames, i) => ({
          tag: label(`private-${i}`, "character", "小雪"),
          via: null,
          count: 3,
          sourceNames: i === 2 ? [] : ["小雪"],
          libraryNames,
        })),
    });
    render(<App />);
    fireEvent.change(await box(), { target: { value: "小雪" } });
    const options = await screen.findAllByRole("option", { name: /角色：小雪/ });
    expect(options.map((row) => row.textContent)).toEqual([
      "角色：小雪图库 收藏、速写3",
      "角色：小雪图库 构图3",
      "角色：小雪图库 构图3",
    ]);
  });

  it("不选候选直接回车就按文字查找，点选候选只查这个标签；图片墙按条件树重新浏览", async () => {
    backend(library);
    render(<App />);
    const input = await box();
    fireEvent.change(input, { target: { value: "某某" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(lastInput()).toEqual({
        conditions: [{ any: [{ kind: "text", text: "某某", dismissed: [] }], negate: false }],
        exact: false,
      }),
    );
    await waitFor(() => expect(lastQuery().conditions).toEqual(resolved(lastInput())));
    const chips = screen.getByRole("list", { name: "查找条件" });
    expect(chips.textContent).toContain("“某某”");
    expect((input as HTMLInputElement).value).toBe("");

    fireEvent.change(input, { target: { value: "某" } });
    fireEvent.click(await screen.findByRole("option", { name: /作者：某某/ }));
    await waitFor(() => expect(lastInput().conditions).toHaveLength(2));
    expect(lastInput().conditions[1]).toEqual({ any: [{ kind: "tag", id: "A", dismissed: [] }], negate: false });
    await waitFor(() => expect(lastQuery().conditions.conditions).toHaveLength(2));
    expect(chips.textContent).toContain("作者：某某");
  });

  it("Alt+回车或 Ctrl 点选把候选加进上一个条件作为“任一”；可以排除或去掉条件", async () => {
    backend(library);
    render(<App />);
    const input = await box();
    fireEvent.change(input, { target: { value: "蓝" } });
    fireEvent.click(await screen.findByRole("option", { name: /蓝发/ }));
    await waitFor(() => expect(lastInput().conditions).toHaveLength(1));

    fireEvent.change(input, { target: { value: "某" } });
    fireEvent.click(await screen.findByRole("option", { name: /角色：某某/ }), { ctrlKey: true });
    await waitFor(() =>
      expect(lastInput().conditions).toEqual([
        {
          any: [
            { kind: "tag", id: "B", dismissed: [] },
            { kind: "tag", id: "C", dismissed: [] },
          ],
          negate: false,
        },
      ]),
    );
    fireEvent.change(input, { target: { value: "紫发" } });
    await screen.findAllByRole("option");
    fireEvent.keyDown(input, { key: "Enter", altKey: true });
    await waitFor(() => expect(lastInput().conditions[0].any).toHaveLength(3));
    expect(screen.getByRole("list", { name: "查找条件" }).textContent).toContain("或");

    fireEvent.click(screen.getByRole("button", { name: "排除这个条件" }));
    await waitFor(() => expect(lastInput().conditions[0].negate).toBe(true));
    expect(screen.getByRole("list", { name: "查找条件" }).textContent).toContain("不要");

    fireEvent.click(screen.getByRole("button", { name: "去掉这个条件" }));
    await waitFor(() => expect(lastQuery().conditions).toEqual({ conditions: [] }));
  });
});

describe("近似查找", () => {
  const box = () => screen.findByRole("combobox", { name: "查找参考图" });
  const chips = () => screen.getByRole("list", { name: "查找条件" });
  const lastInput = () => (sent("workspace_resolve").at(-1) as { input: SearchInput }).input;

  /** 点选“蓝发”作为一个条件。 */
  async function pickBlue() {
    const input = await box();
    fireEvent.change(input, { target: { value: "蓝" } });
    fireEvent.click(await screen.findByRole("option", { name: /蓝发/ }));
    await waitFor(() => expect(chips().textContent).toContain("水色发"));
  }

  it("默认在条件里列出展开的相近标签，一键改回精确查找", async () => {
    backend(library);
    render(<App />);
    await pickBlue();
    expect(chips().textContent).toContain("蓝发或相近：水色发");
    expect(chips().textContent).not.toContain("内置");

    fireEvent.click(screen.getByRole("button", { name: "精确查找", pressed: false }));

    await waitFor(() => expect(lastInput().exact).toBe(true));
    await waitFor(() => expect(chips().textContent).not.toContain("水色发"));
    expect(screen.getByRole("button", { name: "精确查找", pressed: true })).toBeTruthy();
  });

  it("关掉一个相近标签时，“只这次”只改本次条件，“以后都不带”记进个人近似对应表", async () => {
    const openDismissMenu = async () => {
      const trigger = screen.getByRole("button", { name: "不带“水色发”的相近标签" });
      await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
      fireEvent.click(trigger);
    };
    backend(library);
    render(<LocalSearchFixture />);
    await pickBlue();

    await openDismissMenu();
    // 贴着“×”的小菜单：一行说明，两个选项。
    const menu = await screen.findByRole("menu");
    expect(menu.textContent).toContain("不带“水色发”的相近标签：");
    fireEvent.click(within(menu).getByRole("menuitem", { name: "只这次" }));
    await waitFor(() => expect(lastInput().conditions[0].any[0]).toEqual({ kind: "tag", id: "B", dismissed: ["Q"] }));
    await waitFor(() => expect(chips().textContent).not.toContain("水色发"));
    expect(sent("set_tag_approx")).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "去掉这个条件" }));
    await pickBlue();
    await openDismissMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "以后都不带" }));
    await waitFor(() =>
      expect(sent("set_tag_approx")).toEqual([{ libraryId: "L1", a: "B", b: "Q", relation: "notSimilar" }]),
    );
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("加相近标签的候选读取失败时保留输入，不添加相近判断", async () => {
    const fake = backend(library);
    render(<LocalSearchFixture />);
    await pickBlue();
    fake.on("search_candidates", () => Promise.reject({ code: "libraryMoveBusy" }));
    fireEvent.click(screen.getByRole("button", { name: "给“蓝发”加相近标签" }));
    const dialog = within(await screen.findByRole("dialog", { name: "加相近标签" }));
    const input = dialog.getByRole<HTMLInputElement>("combobox");
    fireEvent.change(input, { target: { value: "某" } });
    expect((await dialog.findByRole("alert")).textContent).toContain("无法读取标签");
    expect(dialog.queryByText("没有匹配的标签")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("某");
    expect(sent("set_tag_approx")).toEqual([]);
  });

  it("用“＋”从库内标签里挑一个加为相近标签", async () => {
    backend(library);
    render(<LocalSearchFixture />);
    await pickBlue();

    fireEvent.click(screen.getByRole("button", { name: "给“蓝发”加相近标签" }));
    const dialog = await screen.findByRole("dialog", { name: "加相近标签" });
    fireEvent.change(within(dialog).getByRole("combobox", { name: "挑本图库的标签" }), {
      target: { value: "某" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /作者：某某/ }));

    await waitFor(() =>
      expect(sent("set_tag_approx")).toEqual([{ libraryId: "L1", a: "B", b: "A", relation: "similar" }]),
    );
    expect(screen.queryByRole("dialog", { name: "加相近标签" })).toBeNull();
  });

  it("设置中开启来源标记后，相近标签旁标出来自内置还是个人近似对应表", async () => {
    setShowApproxSource(true);
    backend(library);
    render(<App />);
    await pickBlue();

    await waitFor(() => expect(chips().textContent).toContain("水色发内置"));
  });

  it("没有外部对应的标签旁显示提示图标，有外部对应的不显示", async () => {
    backend(library);
    render(<App />);
    await pickBlue();

    const hints = within(chips()).getAllByRole("img", { name: "没有外部对应，不参与内置相近标签" });
    expect(hints).toHaveLength(1);
    expect(hints[0].previousElementSibling?.textContent).toBe("蓝发");
  });
});

describe("界面缩放", () => {
  const scaleBackend = (saved: number) => {
    let current = saved;
    backend(library, clean, {
      ui_scale: () => current,
      set_ui_scale: (args: Args) => (current = (args as { percent: number }).percent),
    });
  };
  const key = (key: string) => fireEvent.keyDown(window, { key, ctrlKey: true });

  it("Ctrl+= 放大一档、Ctrl+- 缩小一档、Ctrl+0 复位到 100%，从保存的档位开始", async () => {
    scaleBackend(125);
    render(<App />);
    await screen.findAllByRole("img");
    await waitFor(() => expect(sent("ui_scale")).toHaveLength(1));
    await act(async () => {});

    key("=");
    await waitFor(() => expect(sent("set_ui_scale")).toEqual([{ percent: 150 }]));
    key("-");
    key("-");
    await waitFor(() => expect(sent("set_ui_scale")).toEqual([{ percent: 150 }, { percent: 125 }, { percent: 110 }]));
    key("0");
    await waitFor(() => expect(sent("set_ui_scale").at(-1)).toEqual({ percent: 100 }));
  });

  it("连按时写入一次只发一个，上一个完成后再写最后按到的那一档，不会被旧的覆盖", async () => {
    const pending: (() => void)[] = [];
    let current = 100;
    backend(library, clean, {
      ui_scale: () => current,
      set_ui_scale: (args: Args) => {
        const { percent } = args as { percent: number };
        return new Promise((resolve) => pending.push(() => resolve((current = percent))));
      },
    });
    render(<App />);
    await screen.findAllByRole("img");
    await waitFor(() => expect(sent("ui_scale")).toHaveLength(1));
    await act(async () => {});

    key("=");
    key("=");
    key("=");
    await waitFor(() => expect(sent("set_ui_scale")).toEqual([{ percent: 110 }]));
    await act(async () => {
      pending.shift()!();
    });

    await waitFor(() => expect(sent("set_ui_scale")).toEqual([{ percent: 110 }, { percent: 150 }]));
    await act(async () => {
      pending.shift()!();
    });
    await act(async () => {});
    expect(sent("set_ui_scale")).toHaveLength(2);
    expect(current).toBe(150);
  });

  it("到最高、最低档后再按不动作", async () => {
    scaleBackend(200);
    render(<App />);
    await screen.findAllByRole("img");
    await waitFor(() => expect(sent("ui_scale")).toHaveLength(1));
    await act(async () => {});

    key("=");
    await act(async () => {});
    expect(sent("set_ui_scale")).toEqual([]);
  });

  it("设置 › 通用的下拉框显示当前档位，选中即生效", async () => {
    scaleBackend(90);
    render(<App />);
    await screen.findAllByRole("img");
    fireEvent.click(await screen.findByRole("button", { name: "设置" }));
    const select = await screen.findByRole("combobox", { name: "界面缩放" });
    await waitFor(() => expect(select.textContent).toBe("90%"));

    await chooseOption(select, "175%");
    await waitFor(() => expect(sent("set_ui_scale")).toEqual([{ percent: 175 }]));
    await waitFor(() => expect(select.textContent).toBe("175%"));
  });
});

/** 查找条件没变时，条件树重读后图片墙与目录会再读一次。监听恢复的补读不能比平时的一次 `workspace` 通知更多。 */
it("有查找条件时状态监听恢复：各命令的读取次数与收到一次 workspace 通知相同", async () => {
  const WATCHED = ["workspace_resolve", "workspace_browse", "workspace_directories"];
  const reads = () => WATCHED.map((command) => sent(command).length);
  const search = async () => {
    render(<App />);
    const input = await screen.findByRole("combobox", { name: "查找参考图" });
    fireEvent.change(input, { target: { value: "某" } });
    await waitFor(() => expect(sent("workspace_candidates")).toHaveLength(1));
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(sent("workspace_resolve")).toHaveLength(1));
    await quiet();
    return reads();
  };
  /** 等读取次数稳定下来。 */
  const quiet = async () => {
    for (let last = ""; last !== reads().join(); ) {
      last = reads().join();
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    }
  };
  const added = async (before: number[]) => {
    await waitFor(() => expect(sent("workspace_resolve")).toHaveLength(2), { timeout: 5_000 });
    await quiet();
    return reads().map((count, i) => count - before[i]);
  };

  backend(library, clean);
  const beforeNotice = await search();
  await act(() => pushStateChanged(["workspace"]));
  const notice = await added(beforeNotice);
  expect(notice.every((count) => count > 0)).toBe(true);
  cleanup();

  backend(library, clean);
  const gate = rejectStateListen();
  const beforeRecovery = await search();
  gate.allow();
  // 机器忙时读取来得晚，先等够次数，再确认没有多出来的。
  await waitFor(() => expect(reads().map((count, i) => count - beforeRecovery[i])).toEqual(notice), { timeout: 5_000 });
  expect(await added(beforeRecovery)).toEqual(notice);
});
