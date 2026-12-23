// 标签按面板剩下的高度逐级收起。jsdom 不排版：每个露在外面的标签算 40 高，收起按钮算 30，其余内容算 100，面板高度由用例给。
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageTags } from "../bindings/ImageTags";
import type { TagDisplay } from "../bindings/TagDisplay";
import { fakeBackend } from "../test/backend";
import { resize } from "../test/platform";
import { TagDisplayContext } from "../tags/TagDisplayContext";
import { DEFAULT_TAG_DISPLAY } from "../tags/tagConfidence";
import { TagPanel } from "./TagPanel";

const image = (scores: number[], rejected: string[] = []): ImageTags => ({
  imageId: "a",
  tags: scores.map((score) => ({
    tag: { id: `t${score}`, namespace: "general", name: `标签${score}`, untranslated: false, hasExternal: true },
    origins: [{ kind: "source", source: "model:pixai", score }],
  })),
  rejected: rejected.map((name) => ({ id: name, namespace: "general", name, untranslated: false, hasExternal: true })),
});
/** 两高、两中、两低、一个已排除。 */
const MIXED = image([0.95, 0.9, 0.7, 0.5, 0.3, 0.2], ["眼镜"]);

let height = 1000;
const box = () => document.querySelector<HTMLElement>(".insp-fold")!;
/** 照 inspector-specimen.css 的规则数露在外面的标签。 */
function shown() {
  const { fold, open } = box().dataset;
  const hidden = (tier: string | undefined) =>
    open === undefined && ((tier === "low" && fold !== "0") || (tier === "mid" && fold === "2"));
  const chips = [...box().querySelectorAll<HTMLElement>("[data-tier], .is-rejected")];
  return chips.filter((chip) => !hidden(chip.matches(".is-rejected") ? "low" : chip.dataset.tier)).length;
}
const setHeight = (next: number) =>
  act(async () => {
    height = next;
    resize(document.querySelector(".insp-body")!);
  });

beforeEach(() => {
  height = 1000;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.matches(".insp-body") ? height : 0;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(
      0,
      0,
      280,
      this.matches(".selection") && box() ? 100 + shown() * 40 + (box().dataset.fold === "0" ? 0 : 30) : 0,
    );
  });
});
afterEach(() => vi.restoreAllMocks());

async function start(tags: ImageTags, display: TagDisplay = DEFAULT_TAG_DISPLAY) {
  fakeBackend.typed({ catalog_image_tags: { image: tags, identities: [] } });
  render(
    <TagDisplayContext value={display}>
      <div className="insp-body">
        <div className="selection">
          <TagPanel libraryId="L1" ids={["a"]} safe={false} generation={0} onError={() => {}} />
          <textarea aria-label="写字的地方" />
        </div>
      </div>
    </TagDisplayContext>,
  );
  await waitFor(() => expect(box()).toBeTruthy());
}
const more = () => document.querySelector<HTMLButtonElement>(".insp-more-slot:not([hidden]) > .insp-more");

describe("按剩下的高度收起标签", () => {
  it("放得下全部放出；矮一些整档收低可信和已排除；再矮连中可信一起收", async () => {
    await start(MIXED);
    expect(box().dataset.fold).toBe("0");
    expect(more()).toBeNull();
    await setHeight(300);
    expect(box().dataset.fold).toBe("1");
    expect(more()!.textContent).toBe("+ 2 个低可信标签");
    await setHeight(200);
    expect(box().dataset.fold).toBe("2");
    expect(more()!.textContent).toBe("+ 4 个中低可信标签");
    await setHeight(1000);
    expect(box().dataset.fold).toBe("0");
  });

  it("在两档的界线附近来回改高，同一个高度总是同一档，不来回跳", async () => {
    await start(MIXED);
    const at = async (next: number) => {
      await setHeight(next);
      return box().dataset.fold;
    };
    const heights = Array.from({ length: 39 }, (_, i) => 1000 - i * 20);
    const down: (string | undefined)[] = [];
    for (const next of heights) down.push(await at(next));
    const up: (string | undefined)[] = [];
    for (const next of [...heights].reverse()) up.push(await at(next));
    expect(up.reverse()).toEqual(down);
    // 量完再通知一次尺寸变化（浏览器会这样），结果不变。
    await setHeight(300);
    await setHeight(300);
    expect(box().dataset.fold).toBe("1");
  });

  it("末尾的按钮展开、收起；展开时改高也保持展开", async () => {
    await start(MIXED);
    await setHeight(200);
    fireEvent.click(more()!);
    expect(more()!.getAttribute("aria-expanded")).toBe("true");
    expect(more()!.textContent).toBe("收起");
    expect(shown()).toBe(7);
    await setHeight(300);
    expect(box().dataset.open).toBe("true");
    fireEvent.click(more()!);
    expect(box().dataset.open).toBeUndefined();
    expect(more()!.textContent).toBe("+ 2 个低可信标签");
  });

  it("分档照画师在设置里定的界线", async () => {
    await start(MIXED, { ...DEFAULT_TAG_DISPLAY, high: 0.92, low: 0.6 });
    await setHeight(300);
    expect(box().dataset.fold).toBe("1");
    expect(more()!.textContent).toBe("+ 3 个低可信标签");
    await setHeight(150);
    expect(more()!.textContent).toBe("+ 5 个中低可信标签");
  });

  it("按出处分组的样子也照样收起", async () => {
    await start(MIXED, { ...DEFAULT_TAG_DISPLAY, style: "grouped" });
    await setHeight(300);
    expect(screen.getByRole("list", { name: /自动标签/ }).contains(more())).toBe(true);
    expect(more()!.textContent).toBe("+ 2 个低可信标签");
  });

  it("只有高可信标签时不出现收起按钮；只有已排除时收已排除", async () => {
    await start(image([0.95, 0.9], ["眼镜"]));
    await setHeight(150);
    expect(box().dataset.fold).toBe("1");
    expect(more()!.textContent).toBe("+ 1 个已排除标签");
  });

  it("标签都被排除时，已排除的也照样收起、展开", async () => {
    await start(image([], ["眼镜", "帽子", "逆光"]));
    expect(more()).toBeNull();
    await setHeight(150);
    expect(box().dataset.fold).toBe("1");
    expect(more()!.textContent).toBe("+ 3 个已排除标签");
    fireEvent.click(more()!);
    expect(shown()).toBe(3);
  });

  it("正在写备注时标签不跳，写完离开再重算", async () => {
    await start(MIXED);
    const field = screen.getByRole("textbox", { name: "写字的地方" });
    act(() => field.focus());
    await setHeight(200);
    expect(box().dataset.fold).toBe("0");
    act(() => field.blur());
    await waitFor(() => expect(box().dataset.fold).toBe("2"));
  });
});
