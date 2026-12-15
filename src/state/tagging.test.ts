import { afterEach, describe, expect, it } from "vitest";
import { emit } from "@tauri-apps/api/event";
import { waitFor } from "@testing-library/react";
import type { TaggingSnapshot } from "../bindings/TaggingSnapshot";
import { fakeBackend } from "../test/backend";
import { TAGGING_STATUS_KEY as KEY, taggingStatusMirror as mirror } from "./tagging";

const at = (revision: number, tagged = revision): TaggingSnapshot => ({
  state: "running",
  model: "PixAI",
  device: "cpu",
  gpu: null,
  tagged,
  done: 0,
  remaining: 1,
  feedback: { revision, wave: { id: "w", inputOpen: true, tagged, progress: null }, last: null },
});

let stop: (() => void) | null = null;
const watch = () => {
  stop = mirror.subscribe(KEY, () => {});
};
const now = () => mirror.snapshot(KEY).value?.status ?? null;
const revision = () => now()?.feedback?.revision ?? null;

afterEach(() => {
  stop?.();
  stop = null;
});

describe("打标状态镜像（#175）", () => {
  it("先登记事件监听，再读第一份快照：读取途中的变化不会漏掉", async () => {
    fakeBackend.typed({
      // 读取途中后端又变了一次：只有监听已经登记好，这条推送才收得到。
      tagging_status: async () => {
        await emit("tagging-status", at(3));
        return at(2);
      },
    });
    watch();
    await waitFor(() => expect(revision()).toBe(3));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(revision()).toBe(3);
  });

  it("版本比已接受的低的事件不要：晚到的旧推送不倒回", async () => {
    fakeBackend.typed({ tagging_status: at(5) });
    watch();
    await waitFor(() => expect(revision()).toBe(5));
    await emit("tagging-status", at(4));
    await emit("tagging-status", at(3));
    expect(revision()).toBe(5);
    await emit("tagging-status", at(6));
    await waitFor(() => expect(revision()).toBe(6));
  });

  it("先发出的读取回来晚、版本也旧：不盖掉已接受的推送", async () => {
    const read: { answer: ((value: TaggingSnapshot) => void) | null } = { answer: null };
    fakeBackend.typed({ tagging_status: () => new Promise<TaggingSnapshot>((resolve) => (read.answer = resolve)) });
    watch();
    await waitFor(() => expect(read.answer).not.toBeNull());
    await emit("tagging-status", at(8));
    await waitFor(() => expect(revision()).toBe(8));
    read.answer?.(at(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(revision()).toBe(8);
  });

  it("读取在登记之后才发出、回来的版本低于推送：仍留着推送", async () => {
    const read: { answer: ((value: TaggingSnapshot) => void) | null } = { answer: null };
    fakeBackend.typed({ tagging_status: () => new Promise<TaggingSnapshot>((resolve) => (read.answer = resolve)) });
    watch();
    await waitFor(() => expect(read.answer).not.toBeNull());
    await emit("tagging-status", at(9));
    await waitFor(() => expect(revision()).toBe(9));
    // 推送之后再读一次（例如镜像重读）：回来的是更旧的快照。
    read.answer = null;
    mirror.invalidate(KEY);
    await waitFor(() => expect(read.answer).not.toBeNull());
    (read.answer as ((value: TaggingSnapshot) => void) | null)?.(at(7));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(revision()).toBe(9);
  });

  it("没有轮次信息的快照算版本 0：旧后端的状态照常接受", async () => {
    fakeBackend.typed({ tagging_status: { state: "paused" } });
    watch();
    await waitFor(() => expect(now()?.state).toBe("paused"));
    await emit("tagging-status", { state: "starting" });
    await waitFor(() => expect(now()?.state).toBe("starting"));
  });
});
