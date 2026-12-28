// 删除类快捷键的长按护栏：删完焦点会落到下一张，按住不放就一路删下去（#1352）。
// 声明表里删除、移除的动作都要写 `ignoreRepeat: true`；确实要连着响应的，在白名单写明理由。
import { expect, it } from "vitest";
import { type KeyBinding, type KeymapEntry, KeymapRegistry } from "./KeymapRegistry";
import { KEYMAP_ENTRIES } from "./registry";

const ENTRIES: readonly KeymapEntry[] = KEYMAP_ENTRIES;

/** 允许长按连续响应的删除动作：动作名 → 理由。 */
const REPEAT_ALLOWLIST: Record<string, string> = {};

const HOW_TO_FIX =
  "删除、移除类快捷键在 src/keymap/registry.ts 里要写 ignoreRepeat: true，免得按住不放连着删；" +
  "确实要连续响应的，在本文件的 REPEAT_ALLOWLIST 写明理由。";

const DESTRUCTIVE_NAME = /trash|delete|remove/i;
const DESTRUCTIVE_KEYS = ["Delete", "Backspace"];

const keysOf = (entry: KeymapEntry) =>
  entry.bindings.filter((binding): binding is KeyBinding => binding.kind === "key");

/** 名字像删除，或绑在 Delete / Backspace 上：换个叫法（例如 discard）也认得出。 */
const isDestructive = (entry: KeymapEntry) =>
  DESTRUCTIVE_NAME.test(entry.action) || keysOf(entry).some(({ key }) => DESTRUCTIVE_KEYS.includes(key));

const press = ({ key, mod, alt, shift }: KeyBinding, repeat: boolean) =>
  new KeyboardEvent("keydown", { key, repeat, ctrlKey: mod === true, altKey: alt === true, shiftKey: shift === true });

/** 长按时还会响应的删除动作，按真实的匹配规则判断，不只看声明。 */
function repeating(entries: readonly KeymapEntry[]): string[] {
  const registry = new KeymapRegistry(entries);
  return entries
    .filter(isDestructive)
    .filter((entry) => keysOf(entry).some((binding) => registry.matches(entry.action, press(binding, true))))
    .map(({ action }) => action);
}

it("删除类快捷键长按时不连着响应", () => {
  const offenders = repeating(ENTRIES).filter((action) => !(action in REPEAT_ALLOWLIST));
  expect(offenders, HOW_TO_FIX).toEqual([]);
});

it("认得出现有的删除快捷键，点按一下仍然响应", () => {
  const destructive = ENTRIES.filter(isDestructive);
  expect(destructive.map(({ action }) => action)).toEqual(
    expect.arrayContaining(["wall.trash", "viewer.trash", "subscriptionSearch.removeRecent", "captures.delete"]),
  );
  const registry = new KeymapRegistry(ENTRIES);
  const dead = destructive.filter((entry) =>
    keysOf(entry).some((binding) => !registry.matches(entry.action, press(binding, false))),
  );
  expect(dead.map(({ action }) => action)).toEqual([]);
});

it("白名单每项都写了理由，且还在长按响应", () => {
  const stale = Object.entries(REPEAT_ALLOWLIST).filter(
    ([action, reason]) => !reason.trim() || !repeating(ENTRIES).includes(action),
  );
  expect(stale.map(([action]) => action)).toEqual([]);
});

it("漏写 ignoreRepeat 的删除动作报得出来，按名字和按键都认", () => {
  const key = (name: string, options: Partial<KeyBinding> = {}): KeyBinding => ({ kind: "key", key: name, ...options });
  expect(
    repeating([
      { scope: "groups", action: "groups.delete", bindings: [key("x")] },
      { scope: "groups", action: "groups.moveToTrash", bindings: [key("d", { mod: true, shift: true })] },
      { scope: "groups", action: "groups.removeImage", bindings: [key("r")], ignoreRepeat: false },
      { scope: "wall", action: "wall.discard", bindings: [key("Backspace")] },
      { scope: "wall", action: "wall.trash", bindings: [key("Delete")], ignoreRepeat: true },
      { scope: "wall", action: "wall.next", bindings: [key("ArrowRight")] },
    ]),
  ).toEqual(["groups.delete", "groups.moveToTrash", "groups.removeImage", "wall.discard"]);
});
