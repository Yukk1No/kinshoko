import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { animateSafe, motionFrame } from "./motion";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it.each(["finish", "cancel"] as const)("releases once on %s, including the finished microtask", async (event) => {
  const done = vi.fn();
  const motion = animateSafe(document.createElement("div"), [], { duration: 200 }, done);
  motion![event]();
  expect(done).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  expect(vi.getTimerCount()).toBe(0);
  expect(done).toHaveBeenCalledTimes(1);
});

it("allows the delay before cancelling a stalled animation", () => {
  const done = vi.fn();
  const motion = animateSafe(document.createElement("div"), [], { duration: 200, delay: 500 }, done);
  vi.advanceTimersByTime(700);
  expect(done).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(motion?.playState).toBe("idle");
  expect(done).toHaveBeenCalledTimes(1);
});

it("releases a failed start without leaving a timer", () => {
  const el = document.createElement("div");
  vi.spyOn(el, "animate").mockImplementation(() => {
    throw new TypeError("invalid easing");
  });
  const done = vi.fn();
  expect(animateSafe(el, [], { duration: 120 }, done)).toBeUndefined();
  expect(done).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("measures every target before any writes, including removals", () => {
  const targets = new Map(["a", "b"].map((id) => [id, id]));
  const order: string[] = [];
  motionFrame(
    targets,
    (id) => order.push("read " + id),
    (id) => {
      targets.delete(id);
      order.push("write " + id);
    },
  );
  expect(order).toEqual(["read a", "read b", "write a", "write b"]);
});

it("handles cancellation through finished even when no event arrives", async () => {
  const el = document.createElement("div");
  const { promise: finished, reject } = Promise.withResolvers<Animation>();
  vi.spyOn(el, "animate").mockReturnValue({ finished } as Animation);
  const done = vi.fn();
  animateSafe(el, [], { duration: 120 }, done);
  reject(new DOMException("Cancelled", "AbortError"));
  await Promise.resolve();
  expect(done).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
