// @vitest-environment jsdom
import "../i18n";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NoticeCard, NoticeLine } from "./NoticeCard";
import { type ToastApi, ToastProvider, useToast } from "./Toast";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const render = async (children: ReactNode) => {
  if (!root) {
    const host = document.createElement("div");
    host.id = "page";
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root?.render(children));
};
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

const cards = () => [...document.querySelectorAll<HTMLElement>(".k-notice-lane .k-task")];
const icon = <svg />;

describe("通知卡", () => {
  it("写在页面里，停到右下角那一列；不渲染就收起，那一列也不留", async () => {
    await render(
      <ToastProvider>
        <NoticeCard label="第一张" icon={icon} title="第一张" />
        <NoticeCard label="第二张" icon={icon} title="第二张" />
      </ToastProvider>,
    );
    expect(document.querySelector("#page")?.textContent).toBe("");
    expect(cards().map((card) => card.getAttribute("aria-label"))).toEqual(["第一张", "第二张"]);
    await render(<ToastProvider>{null}</ToastProvider>);
    expect(document.querySelector(".k-notice-lane")).toBeNull();
  });

  it("后出现的排在最下面", async () => {
    const at = (early: boolean) => (
      <ToastProvider>
        {early && <NoticeCard key="a" label="后出现" icon={icon} title="后出现" />}
        <NoticeCard key="b" label="先出现" icon={icon} title="先出现" />
      </ToastProvider>
    );
    await render(at(false));
    await render(at(true));
    expect(cards().map((card) => card.getAttribute("aria-label"))).toEqual(["先出现", "后出现"]);
  });

  it("卡片不是相邻的 section，设置页的段距不会加到卡片之间", async () => {
    await render(
      <ToastProvider>
        <NoticeCard label="甲" icon={icon} title="甲" />
        <NoticeCard label="乙" icon={icon} title="乙" />
      </ToastProvider>,
    );
    expect(cards()).toHaveLength(2);
    expect(document.querySelector("section + section")).toBeNull();
  });

  it("只有标题时操作与标题同一行，有正文或进度时放到最下面一行", async () => {
    const actions = [{ label: "打开", kind: "main" as const, onClick: () => {} }];
    await render(
      <ToastProvider>
        <NoticeCard label="短" icon={icon} title="短" actions={actions} />
        <NoticeCard label="长" icon={icon} title="长" actions={actions}>
          <NoticeLine>正文</NoticeLine>
        </NoticeCard>
        <NoticeCard
          label="进度"
          icon={icon}
          title="进度"
          progress={{ label: "进度", value: 3, max: 6 }}
          actions={actions}
        />
      </ToastProvider>,
    );
    const [short, long, progress] = cards();
    expect(short.querySelector(".k-notice-row > .k-notice-action.is-main")).toBeTruthy();
    for (const card of [long, progress])
      expect(card.querySelector(".k-notice-text > .k-notice-actions > .k-notice-action")).toBeTruthy();
    expect(progress.querySelector("progress")?.getAttribute("aria-valuenow")).toBe("3");
  });

  it("撤销是带名字的图标键；给了 onClose 才有关闭键", async () => {
    const undo = vi.fn();
    const close = vi.fn();
    await render(
      <ToastProvider>
        <NoticeCard label="甲" icon={icon} title="甲" actions={[{ kind: "undo", onClick: undo }]} />
        <NoticeCard label="乙" icon={icon} title="乙" onClose={close} closeLabel="收起" />
      </ToastProvider>,
    );
    const [first, second] = cards();
    await act(async () => first.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')?.click());
    expect(undo).toHaveBeenCalledOnce();
    expect(first.querySelector(".k-notice-close")).toBeNull();
    await act(async () => second.querySelector<HTMLButtonElement>('button[aria-label="收起"]')?.click());
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("轻提示与通知卡共用一套零件", () => {
  let toast: ToastApi;
  const Grab = () => {
    toast = useToast();
    return null;
  };

  it("操作的底色按语气定：平常是下一步，出错与要留意的是白底细边", async () => {
    await render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    const action = { label: "查看", onClick: () => {} };
    await act(async () => {
      toast.show({ title: "平常", action });
      toast.show({ title: "留意", tone: "alert", action });
      toast.error("出错", { action });
    });
    const main = (title: string) =>
      [...document.querySelectorAll(".k-toast")]
        .find((el) => el.querySelector(".k-toast-title")?.textContent === title)
        ?.querySelector(".k-toast-action")
        ?.classList.contains("is-main");
    expect([main("平常"), main("留意"), main("出错")]).toEqual([true, false, false]);
  });

  it("轻提示能带进度条，更新时原地换数", async () => {
    await render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    let id = "";
    const at = (value: number) => ({ title: "正在下载", progress: { label: "正在下载", value, max: 100 }, timeout: 0 });
    await act(async () => {
      id = toast.show(at(10));
    });
    await act(async () => toast.update(id, at(60)));
    const bars = document.querySelectorAll(".k-toast progress");
    expect([...bars].map((bar) => bar.getAttribute("aria-valuenow"))).toEqual(["60"]);
  });
});
