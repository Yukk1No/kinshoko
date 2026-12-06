import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Resolution } from "../bindings/Resolution";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { useOpenCollected } from "./openCollected";

// “在图库里查看”（#956）的导航凭据：只有点下去那一刻的这一次、安全模式与订阅页都没变，回复才算数。

const card: WorkspaceCard = {
  id: "c1",
  width: 10,
  height: 10,
  adult: false,
  libraryId: "L",
  imageId: "i1",
  sources: [],
};
const target = { workId: "1", pageCount: 2, page: 1 };

let fake: ReturnType<typeof fakeBackend.typed>;
let replies: Array<{ resolve: (r: Resolution) => void; reject: (e: unknown) => void }>;
beforeEach(() => {
  replies = [];
  fake = fakeBackend.typed({
    subscription_resolve_collected_reference: () =>
      new Promise<Resolution>((resolve, reject) => {
        replies.push({ resolve, reject });
      }),
  });
});
afterEach(cleanup);

const wrapper = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>;

function mount(initial: { safe: boolean; here: boolean }) {
  const open = vi.fn();
  const view = renderHook((props: { safe: boolean; here: boolean }) => useOpenCollected({ ...props, open }), {
    initialProps: initial,
    wrapper,
  });
  return { open, ...view };
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });
const toasts = () => [...document.querySelectorAll(".k-toast")].map((el) => el.textContent ?? "");

describe("在图库里查看", () => {
  it("按点下去时的安全模式解析；能打开时交出核验过的卡片", async () => {
    const { open, result } = mount({ safe: true, here: true });
    act(() => result.current(target));
    expect(fake.calls("subscription_resolve_collected_reference")[0].args).toEqual({ target, safeMode: true });
    replies[0].resolve({ kind: "open", card });
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(card);
    expect(toasts()).toEqual([]);
  });

  it("回复之前换了安全模式：安静丢掉，不切走也不提示", async () => {
    const { open, result, rerender } = mount({ safe: false, here: true });
    act(() => result.current(target));
    rerender({ safe: true, here: true });
    replies[0].resolve({ kind: "open", card });
    await settle();
    expect(open).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it("换了安全模式又换回来，之前的回复仍作废", async () => {
    const { open, result, rerender } = mount({ safe: false, here: true });
    act(() => result.current(target));
    rerender({ safe: true, here: true });
    rerender({ safe: false, here: true });
    replies[0].resolve({ kind: "open", card });
    await settle();
    expect(open).not.toHaveBeenCalled();
  });

  it("回复之前离开了订阅页：成功、打不开与出错都安静丢掉", async () => {
    const { open, result, rerender } = mount({ safe: false, here: true });
    act(() => result.current(target));
    act(() => result.current(target));
    rerender({ safe: false, here: false });
    replies[1].resolve({ kind: "unavailable" });
    replies[0].reject({ code: "io" });
    await settle();
    expect(open).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it("又点了一次：只认最后一次点的回复", async () => {
    const { open, result } = mount({ safe: false, here: true });
    act(() => result.current(target));
    act(() => result.current({ ...target, page: null }));
    replies[1].resolve({ kind: "open", card: { ...card, id: "c2" } });
    replies[0].resolve({ kind: "open", card });
    await settle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0][0].id).toBe("c2");
  });

  it("打不开（回收站、安全模式遮住、离线、没有记录）时留在原处，给一条不说原因的轻提示", async () => {
    const { open, result } = mount({ safe: true, here: true });
    act(() => result.current(target));
    replies[0].resolve({ kind: "unavailable" });
    await settle();
    expect(open).not.toHaveBeenCalled();
    expect(toasts()).toEqual(["无法在图库里查看"]);
  });

  it("解析出错时报一次错误", async () => {
    const { open, result } = mount({ safe: false, here: true });
    act(() => result.current(target));
    replies[0].reject({ code: "io" });
    await settle();
    expect(open).not.toHaveBeenCalled();
    const shown = toasts();
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatch(/^无法在图库里查看：/);
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
  });
});
