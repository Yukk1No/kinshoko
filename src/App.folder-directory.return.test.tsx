// 从查找跳进文件夹后回到原来的查找（#519）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import { emit } from "@tauri-apps/api/event";
import { colorReplies, openPanel, preset, rgb, stubRulerLayout } from "./colors/colors.fixtures";
import { pushStateChanged } from "./test/stateChanged";
import type { ImageDetail } from "./bindings/ImageDetail";
import type { SearchInput } from "./bindings/SearchInput";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import type { WorkspacePage } from "./bindings/WorkspacePage";
import type { WorkspaceQuery } from "./bindings/WorkspaceQuery";
import {
  backend,
  card,
  inFolder,
  lastQuery,
  libraries,
  row,
  select,
  status,
  target,
  tile,
} from "./App.folder-directory.fixtures";
import "./test/subscriptionsPage";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const offer = () => screen.queryByRole("button", { name: "返回查找" });
const box = () => screen.findByRole("combobox", { name: "查找参考图" });

async function type(text: string, alternative = false) {
  const field = await box();
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter", altKey: alternative });
}

/** 查找框里画师看得见的样子：条件块的文字与按下状态、精确查找开关。 */
function searchBox() {
  const exact = screen.getByRole("button", { name: "精确查找" });
  const root = exact.parentElement as HTMLElement;
  const buttons = [...root.querySelectorAll("button")].map(
    (b) => `${b.getAttribute("aria-label") ?? b.textContent}:${b.getAttribute("aria-pressed") ?? ""}`,
  );
  return { text: root.textContent, buttons };
}

/** 两个条件：“手”或“脚”，再加排除“帽”；精确查找打开。返回交给后端解析的输入。 */
const safeOn = () =>
  waitFor(() => expect(screen.getByRole("button", { name: /安全模式/ }).getAttribute("aria-pressed")).toBe("true"));

async function searchedJump(safe = false, beforeJump?: (app: ReturnType<typeof backend>) => Promise<void>) {
  const app = backend();
  if (safe) app.on("safe_mode", true);
  render(<App />);
  if (safe) await safeOn();
  await type("手");
  await type("脚", true);
  await type("帽");
  fireEvent.click(screen.getAllByRole("button", { name: /^排除/ }).at(-1) as HTMLElement);
  fireEvent.click(screen.getByRole("button", { name: "精确查找" }));
  const resolved = () => app.calls("workspace_resolve").at(-1)!.args.input as SearchInput;
  await waitFor(() => expect(resolved()).toMatchObject({ exact: true, conditions: { length: 2 } }));
  await waitFor(() => expect(lastQuery(app).conditions.conditions.length).toBeGreaterThan(0));
  await select("sha-target");
  const before = { input: resolved(), query: lastQuery(app), box: searchBox() };
  await beforeJump?.(app);
  const sent = app.calls("workspace_browse").length;
  fireEvent.click(await row("参考 / 发型"));
  await waitFor(() => expect(offer()).toBeTruthy());
  return { app, before, sent, resolved };
}

describe("跳进文件夹后返回查找（#519）", () => {
  it("回到原范围和条件（任一、排除、精确、文字），原图仍选中", async () => {
    const { app, before, sent, resolved } = await searchedJump();
    await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(0));
    // 跳过去不再按旧条件查那个文件夹。
    const jumped = app.calls("workspace_browse").slice(sent);
    expect(
      jumped.map((c) => (c.args.query as { conditions: { conditions: unknown[] } }).conditions.conditions),
    ).toEqual([[]]);

    fireEvent.click(offer() as HTMLElement);
    await waitFor(() =>
      expect(lastQuery(app)).toMatchObject({ scope: before.query.scope, conditions: before.query.conditions }),
    );
    expect(resolved()).toEqual(before.input);
    await waitFor(() => expect(searchBox()).toEqual(before.box));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(offer()).toBeNull();
    // 上面的解析可能来自缓存：改一下精确查找，发给后端的新输入里条件还是原来那些。
    fireEvent.click(screen.getByRole("button", { name: "精确查找" }));
    await waitFor(() => expect(resolved()).toEqual({ ...before.input, exact: false }));
  });

  it("正在找的颜色跳过去时清掉，返回时放回", async () => {
    const app = backend();
    for (const command of ["color_counts", "color_spread", "palette_fill_status"] as const)
      app.on(command, colorReplies[command] as never);
    const asked = () => (app.calls("workspace_browse").at(-1)!.args.query as WorkspaceQuery).colors;
    stubRulerLayout();
    render(<App />);
    await select("sha-target");
    await openPanel();
    fireEvent.click(preset("greyPurple"));
    const painted = { all: [rgb("greyPurple")], any: [], tolerance: "medium" };
    await waitFor(() => expect(asked()).toEqual(painted));

    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(offer()).toBeTruthy());
    await waitFor(() => expect(asked()).toBeUndefined());

    fireEvent.click(offer() as HTMLElement);
    await waitFor(() => expect(asked()).toEqual(painted));
  });

  it("没在查找时跳转：不提示", async () => {
    backend();
    render(<App />);
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(tile("sha-target").getAttribute("aria-selected")).toBe("true"));
    expect(offer()).toBeNull();
    expect(screen.queryByText("已清掉查找条件")).toBeNull();
  });

  it.each([
    ["又开始查找", async () => await type("眼")],
    ["换了浏览范围", async () => fireEvent.click(screen.getByRole("button", { name: /全部图片/ }))],
    ["切了安全模式", async () => fireEvent.click(screen.getByRole("button", { name: /安全模式/ }))],
  ])("%s：返回入口收掉", async (_, act_) => {
    await searchedJump();
    await act(async () => {
      await act_();
    });
    await waitFor(() => expect(offer()).toBeNull());
  });
});

const found = (ids: WorkspaceCard[]): WorkspacePage => ({ cards: ids, total: ids.length, nextCursor: null, status });

describe("返回查找的边界（#519）", () => {
  /** 查找结果换成一大批，目标图在 `at`（-1 表示没有了）。 */
  function later(app: ReturnType<typeof backend>, at: number) {
    const many = Array.from({ length: 1400 }, (_, i) => (i === at ? target : card(`sha-m${i}`, "L2", `m${i}`)));
    app.on("workspace_browse", (args) => {
      const query = args.query as { scope: { kind: string }; cursor: string | null; limit: number };
      if (query.scope.kind !== "all") return found([target]);
      const from = Number(query.cursor ?? 0);
      const to = from + query.limit;
      return { ...found(many.slice(from, to)), total: many.length, nextCursor: to < many.length ? String(to) : null };
    });
  }

  it("原图在很后面的页：读到它并选中", async () => {
    const { app } = await searchedJump();
    later(app, 1200);
    fireEvent.click(offer() as HTMLElement);
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"), { timeout: 15000 });
  });

  it("原图已不在查找结果里：条件照样回来，不选别的，不报错", async () => {
    const { app, before } = await searchedJump();
    later(app, -1);
    fireEvent.click(offer() as HTMLElement);
    await waitFor(() => expect(lastQuery(app).conditions).toEqual(before.query.conditions));
    await waitFor(() => expect(tile("sha-m0")).toBeTruthy(), { timeout: 15000 });
    expect(document.querySelectorAll('[data-wall-item][aria-selected="true"]')).toHaveLength(0);
    expect(screen.queryByText(/无法定位/)).toBeNull();
  });

  it("图库离线：返回入口收掉", async () => {
    await searchedJump();
    const offline = [
      libraries[0],
      { ...libraries[1], unavailable: { code: "libraryUnavailable" as const, message: "offline" } },
    ];
    await act(() => emit("workspace-changed", { revision: "r2", libraries: offline }));
    await waitFor(() => expect(offer()).toBeNull());
  });
});

describe("返回查找与慢回应（#519）", () => {
  const never = () => new Promise<never>(() => {});

  it("关安全模式、后端还没确认：返回入口当即收掉，点不回旧内容，也不按新视角查", async () => {
    const { app } = await searchedJump(true);
    app.on("set_safe_mode", never);
    const stale = offer() as HTMLElement;
    const queries = app.calls("workspace_browse").length;
    fireEvent.click(screen.getByRole("button", { name: /安全模式/ }));
    await waitFor(() => expect(offer()).toBeNull());
    fireEvent.click(stale);
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(app.calls("workspace_browse")).toHaveLength(queries);
  });

  it("关安全模式、后端还没确认：在途定位当即作废", async () => {
    const key = `kinshoko.wall.workspace.${JSON.stringify(inFolder("L2", "RH"))}`;
    const app = backend();
    app.on("safe_mode", true);
    app.on("set_safe_mode", never);
    let answer = () => {};
    app.on("workspace_browse", (args) => {
      if ((args.query as { scope: { kind: string } }).scope.kind === "all") return found([target]);
      return new Promise<WorkspacePage>((resolve) => (answer = () => resolve(found([target]))));
    });
    render(<App />);
    await safeOn();
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(localStorage.getItem(key)).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /安全模式/ }));
    await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
    await act(async () => answer());
    expect(screen.queryByText(/无法定位/)).toBeNull();
  });

  it("返回时解析迟迟不回：墙只按原条件查，从不查无条件结果", async () => {
    const { app, before } = await searchedJump();
    app.on("workspace_resolve", never);
    const queries = app.calls("workspace_browse").length;
    fireEvent.click(offer() as HTMLElement);
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    const returned = app.calls("workspace_browse").slice(queries);
    expect(returned.length).toBeGreaterThan(0);
    for (const call of returned) {
      expect(call.args.query).toMatchObject({ scope: before.query.scope, conditions: before.query.conditions });
    }
  });

  it("新条件还没解析出来就跳转：拿不出对得上的结果，不给返回", async () => {
    const app = backend();
    render(<App />);
    await type("手");
    await waitFor(() => expect(lastQuery(app).conditions.conditions.length).toBeGreaterThan(0));
    await select("sha-target");
    app.on("workspace_resolve", never);
    await type("脚");
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(tile("sha-target").getAttribute("aria-selected")).toBe("true"));
    expect(offer()).toBeNull();
  });
});

describe("返回查找与连点安全模式（#519）", () => {
  it("后端还没确认时连点两下：开关回到原样，返回入口照样收掉", async () => {
    const { app } = await searchedJump(true);
    app.on("set_safe_mode", () => new Promise<never>(() => {}));
    const book = screen.getByRole("button", { name: /安全模式/ });
    fireEvent.click(book);
    fireEvent.click(book);
    expect(book.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(offer()).toBeNull());
  });
});

describe("返回查找的焦点（#519）", () => {
  it("点返回后不用补点就能按 Enter 打开原图", async () => {
    await searchedJump();
    const action = offer() as HTMLElement;
    act(() => action.focus());
    expect(document.activeElement).toBe(action);
    fireEvent.click(action);
    expect(document.activeElement).toBe(document.querySelector(".wall-host"));
    await waitFor(() => expect(document.activeElement).toBe(tile("sha-target")));
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    await waitFor(() => expect(document.querySelector(".viewer")).not.toBeNull());
  });

  it("等待返回结果时点了查找输入框：定位不拿走焦点", async () => {
    const { app } = await searchedJump();
    let finish: (page: WorkspacePage) => void = () => {};
    const deferred = new Promise<WorkspacePage>((resolve) => {
      finish = resolve;
    });
    app.on("workspace_browse", () => deferred);
    const action = offer() as HTMLElement;
    act(() => action.focus());
    fireEvent.click(action);
    const field = await box();
    act(() => field.focus());
    expect(document.activeElement).toBe(field);
    await act(() => finish(found([target])));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    await act(async () => {
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    });
    expect(document.activeElement).toBe(field);
  });
});

describe("返回查找和订阅页切换（#519）", () => {
  it("去订阅页的过渡还未结束：旧返回入口已作废", async () => {
    document.documentElement.style.setProperty("--t-slow", "260ms");
    document.documentElement.style.setProperty("--t-fast", "120ms");
    try {
      const { app } = await searchedJump();
      const action = offer() as HTMLElement;
      const { status: subscriptionStatus } = await import("./subscriptions/subscriptions.fixtures");
      await act(() => emit("subscription-status", subscriptionStatus()));
      fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
      expect(document.querySelector('[data-swap-under="leave"]')).not.toBeNull();
      expect(offer()).toBeNull();
      fireEvent.click(action);
      expect(lastQuery(app)).toMatchObject({ scope: { kind: "library" } });
    } finally {
      document.documentElement.style.removeProperty("--t-slow");
      document.documentElement.style.removeProperty("--t-fast");
    }
  });
});

describe("返回查找和词表变更（#519）", () => {
  it("词表变更已通知：旧返回入口失效，不拿已保存的词表查找", async () => {
    const { app } = await searchedJump();
    const action = offer() as HTMLElement;
    await act(async () => {
      await pushStateChanged(["vocabulary", "vocabulary:L2", "library:L2"]);
      await emit("library-event", { kind: "vocabularyChanged", libraryId: "L2", revision: 9 });
    });
    expect(offer()).toBeNull();
    fireEvent.click(action);
    expect(lastQuery(app)).toMatchObject({ scope: { kind: "library" } });
  });
});

describe("返回提示的身份与备注写入（#519）", () => {
  it("订阅过渡后切回同视图：退场中的旧返回按钮也不能再执行", async () => {
    document.documentElement.style.setProperty("--t-slow", "260ms");
    document.documentElement.style.setProperty("--t-fast", "120ms");
    try {
      const { app } = await searchedJump();
      const { status: subscriptionStatus } = await import("./subscriptions/subscriptions.fixtures");
      await act(() => emit("subscription-status", subscriptionStatus()));
      const action = offer() as HTMLElement;
      const toast = action.closest(".k-toast")!;
      // 保持真正的退场按钮挂载，模拟指针尚能点到它的窗口。
      vi.stubGlobal("BASE_UI_ANIMATIONS_DISABLED", false);
      Object.defineProperty(toast, "getAnimations", { value: () => [{ finished: new Promise(() => {}) }] });
      fireEvent.click(await screen.findByRole("button", { name: "订阅" }));
      expect(document.querySelector('[data-swap-under="leave"]')).not.toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "图片与文件夹" }));
      expect(action.isConnected).toBe(true);
      const before = app.calls("workspace_browse").length;
      fireEvent.click(action);
      expect(app.calls("workspace_browse")).toHaveLength(before);
      expect(lastQuery(app)).toMatchObject({ scope: inFolder("L2", "RH") });
    } finally {
      document.documentElement.style.removeProperty("--t-slow");
      document.documentElement.style.removeProperty("--t-fast");
    }
  });
});

describe("普通备注和词表变更的返回入口（#519）", () => {
  it("失焦的备注保存晚到，真实图片变更通知不收掉返回入口", async () => {
    const draft = "灯下的参考备注";
    let finish!: (value: ImageDetail[]) => void;
    const { app, before } = await searchedJump(false, async (app) => {
      app.on(
        "edit",
        () =>
          new Promise<ImageDetail[]>((resolve) => {
            finish = resolve;
          }),
      );
      const note = await screen.findByRole("textbox", { name: "备注" });
      const folder = await row("参考 / 发型");
      act(() => note.focus());
      fireEvent.change(note, { target: { value: draft } });
      act(() => folder.focus());
    });
    expect(app.calls("edit").map(({ args }) => args)).toEqual([
      { libraryId: "L2", ids: ["j9"], edits: [{ kind: "setNote", text: draft }] },
    ]);
    await act(async () => {
      await emit("library-event", { kind: "imagesChanged", libraryId: "L2", imageIds: ["j9"] });
      finish([
        {
          id: "j9",
          originalName: "L2/j9",
          width: 1,
          height: 1,
          collectedAt: 0,
          sourceLinks: [],
          folders: [
            { id: "RH", name: "发型" },
            { id: "PH", name: "人物" },
          ],
          deletedAt: null,
          note: { manual: draft, sources: [] },
          versions: { previous: null, newer: [] },
          taggingFailure: null,
          rating: { imageId: "j9", suggested: null, manual: null, effective: null },
        },
      ]);
      await pushStateChanged(["workspace"]);
      await emit("workspace-changed", { ...status, revision: "r2" });
    });
    const action = offer() as HTMLElement;
    expect(action).not.toBeNull();
    fireEvent.click(action);
    await waitFor(() =>
      expect(lastQuery(app)).toMatchObject({ scope: before.query.scope, conditions: before.query.conditions }),
    );
  });

  it("词表换代后的新解析未回来：跳文件夹时不提供旧条件的返回", async () => {
    const app = backend();
    render(<App />);
    await type("手");
    await waitFor(() => expect(lastQuery(app).conditions.conditions.length).toBeGreaterThan(0));
    await select("sha-target");
    const resolves = app.calls("workspace_resolve").length;
    app.on("workspace_resolve", () => new Promise<never>(() => {}));
    await act(() => pushStateChanged(["vocabulary", "vocabulary:L2", "library:L2"]));
    await waitFor(() => expect(app.calls("workspace_resolve")).toHaveLength(resolves + 1));
    await act(() => emit("library-event", { kind: "vocabularyChanged", libraryId: "L2", revision: 9 }));
    expect(app.calls("workspace_resolve")).toHaveLength(resolves + 1);
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(lastQuery(app)).toMatchObject({ scope: inFolder("L2", "RH") }));
    expect(offer()).toBeNull();
  });
});

it("个人近似对应删除完成后作废已保存的返回条件", async () => {
  const { app } = await searchedJump();
  const action = offer() as HTMLElement;
  app.on("edit_shared_approx", null);
  const { editSharedApprox } = await import("./ipc");
  await act(() => editSharedApprox({ kind: "remove", a: "A", b: "B" }, false));
  expect(offer()).toBeNull();
  fireEvent.click(action);
  expect(lastQuery(app)).toMatchObject({ scope: inFolder("L2", "RH") });
});
