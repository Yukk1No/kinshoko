import { ArtistOrigin, ArtistJump } from "../subscriptions/artistJump";
import { status } from "../subscriptions/subscriptions.fixtures";
import { ToastProvider } from "../ui/Toast";
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { ImageRating } from "../bindings/ImageRating";
import { SelectionPanel } from "./SelectionPanel";
import { fakeBackend } from "../test/backend";
import { chooseValue, optionNames } from "../test/select";
import { tipText } from "../test/tip";

const NO_TAGS = { image: { imageId: "img", tags: [], rejected: [] }, identities: [] };

function detail(rating: Partial<ImageRating>): ImageDetail {
  return {
    id: "img",
    originalName: "img.png",
    width: 10,
    height: 10,
    folders: [],
    note: { manual: null, sources: [] },
    deletedAt: null,
    collectedAt: 0,
    sourceLinks: [],
    versions: { previous: null, newer: [] },
    taggingFailure: null,
    rating: { imageId: "img", suggested: "explicit", manual: null, effective: "explicit", ...rating },
  };
}

function backend(initial: ImageDetail, afterEdit: ImageDetail) {
  const edits: unknown[] = [];
  fakeBackend.typed({
    catalog_image_tags: NO_TAGS,
    image: initial,
    edit: (args) => {
      edits.push(args.edits);
      return [afterEdit];
    },
  });
  return edits;
}

function renderPanel() {
  render(
    <SelectionPanel libraryId="L1" selected={new Set(["img"])} onClear={() => {}} reloadKey={0} onError={() => {}} />,
  );
}

const ratingBox = () => screen.findByRole("combobox", { name: "内容分级" });
const shows = (value: string) =>
  waitFor(async () => expect((await ratingBox()).getAttribute("data-value")).toBe(value));

describe("选中一张图：内容分级（#518）", () => {
  it("自动分级：显示模型给的那一档并写“自动”，别的档不写", async () => {
    const edits = backend(detail({}), detail({}));
    renderPanel();
    const box = await ratingBox();
    expect(box.textContent).toBe("成人 自动");
    expect(await optionNames(box)).toEqual(["全年龄", "轻度", "敏感", "成人 自动"]);
    expect(edits).toEqual([]);
  });

  it("画师改成别的分级：“自动”留在模型给的那一档上", async () => {
    const edits = backend(detail({}), detail({ manual: "general", effective: "general" }));
    renderPanel();
    await chooseValue(await ratingBox(), "general");
    expect(edits).toEqual([[{ kind: "setRating", rating: "general" }]]);
    await shows("general");
    const box = await ratingBox();
    expect(box.textContent).toBe("全年龄");
    expect(await optionNames(box)).toEqual(["全年龄", "轻度", "敏感", "成人 自动"]);
  });

  it("没有自动分级时写“未分级”，哪一档都不写“自动”；画师选的那一档照常生效", async () => {
    backend(
      detail({ suggested: null, manual: null, effective: null }),
      detail({ suggested: null, manual: "sensitive", effective: "sensitive" }),
    );
    renderPanel();
    const box = await ratingBox();
    expect(box.textContent).toBe("未分级");
    expect(await optionNames(box)).toEqual(["未分级", "全年龄", "轻度", "敏感", "成人"]);
    await chooseValue(box, "sensitive");
    await shows("sensitive");
    expect((await ratingBox()).textContent).toBe("轻度");
  });

  it("安全模式下改成含成人内容的分级，图被封印，随即取消选择", async () => {
    backend(
      detail({ suggested: "general", effective: "general" }),
      detail({ suggested: "general", manual: "explicit", effective: "explicit" }),
    );
    let cleared = false;
    render(
      <SelectionPanel
        libraryId="L1"
        selected={new Set(["img"])}
        onClear={() => (cleared = true)}
        reloadKey={0}
        onError={() => {}}
        safeMode
      />,
    );

    const rating = await ratingBox();
    await chooseValue(rating, "explicit");

    await waitFor(() => expect(cleared).toBe(true));
  });

  it("安全模式范围为轻度及以上（sensitive）时，改为轻度即取消选择；改为全年龄保持选中", async () => {
    let current = detail({ suggested: "general", effective: "general" });
    fakeBackend.typed({
      catalog_image_tags: NO_TAGS,
      image: () => current,
      edit: (args) => {
        const rating = (args.edits as { kind: string; rating?: ImageRating["effective"] }[])[0]?.rating ?? null;
        current = detail({ suggested: "general", manual: rating, effective: rating });
        return [current];
      },
    });
    let clears = 0;
    render(
      <SelectionPanel
        libraryId="L1"
        selected={new Set(["img"])}
        onClear={() => (clears += 1)}
        reloadKey={0}
        onError={() => {}}
        safeMode
        safeModeScope="sensitive"
      />,
    );

    const rating = await ratingBox();
    await chooseValue(rating, "general");
    await act(async () => {});
    expect(clears).toBe(0);

    await chooseValue(rating, "sensitive");
    await waitFor(() => expect(clears).toBe(1));
  });

  it("安全模式范围为仅成人（explicit）时，改为敏感保持选中；改为成人才取消选择", async () => {
    let current = detail({ suggested: "general", effective: "general" });
    fakeBackend.typed({
      catalog_image_tags: NO_TAGS,
      image: () => current,
      edit: (args) => {
        const rating = (args.edits as { kind: string; rating?: ImageRating["effective"] }[])[0]?.rating ?? null;
        current = detail({ suggested: "general", manual: rating, effective: rating });
        return [current];
      },
    });
    let clears = 0;
    render(
      <SelectionPanel
        libraryId="L1"
        selected={new Set(["img"])}
        onClear={() => (clears += 1)}
        reloadKey={0}
        onError={() => {}}
        safeMode
        safeModeScope="explicit"
      />,
    );

    const rating = await ratingBox();
    await chooseValue(rating, "questionable");
    await shows("questionable");
    expect(clears).toBe(0);

    await chooseValue(rating, "explicit");
    await waitFor(() => expect(clears).toBe(1));
  });

  it("安全模式关闭时，即使范围为轻度及以上、改为成人也不取消选择", async () => {
    backend(
      detail({ suggested: "general", effective: "general" }),
      detail({ suggested: "general", manual: "explicit", effective: "explicit" }),
    );
    let cleared = false;
    render(
      <SelectionPanel
        libraryId="L1"
        selected={new Set(["img"])}
        onClear={() => (cleared = true)}
        reloadKey={0}
        onError={() => {}}
        safeMode={false}
        safeModeScope="sensitive"
      />,
    );

    const rating = await ratingBox();
    await chooseValue(rating, "explicit");
    await shows("explicit");
    expect(cleared).toBe(false);
  });

  it("选写着“自动”的那一档就是改回自动，不另放按钮", async () => {
    const edits = backend(detail({ manual: "general", effective: "general" }), detail({}));
    renderPanel();
    await chooseValue(await ratingBox(), "explicit");
    await waitFor(() => expect(edits).toEqual([[{ kind: "revertRating" }]]));
    await shows("explicit");
  });

  it("不在任何文件夹里时没有文件夹这一行", async () => {
    backend(detail({}), detail({}));
    renderPanel();
    await ratingBox();
    expect(screen.queryByRole("list", { name: "所在文件夹" })).toBeNull();
    expect(screen.queryByText("不在任何文件夹里")).toBeNull();
  });
});

it("当前选择的有效详情请求失败仍交给错误提示", async () => {
  const problems: string[] = [];
  fakeBackend.typed({
    catalog_image_tags: NO_TAGS,
    image: () => Promise.reject("读取资料库失败"),
  });
  render(
    <SelectionPanel
      libraryId="L1"
      selected={new Set(["img"])}
      reloadKey={0}
      onClear={() => {}}
      onError={(message) => problems.push(String(message))}
    />,
  );
  await waitFor(() => expect(problems).toEqual(["读取资料库失败"]));
});

it("单张详情读失败后改成多选，标签面板照常出现", async () => {
  fakeBackend.typed({
    image: () => Promise.reject({ code: "unknownImage" }),
    catalog_image_tags: NO_TAGS,
    workspace_sidebar: { all: 2, trash: 0, folders: [] },
  });
  const panel = (ids: string[]) => (
    <SelectionPanel libraryId="L1" selected={new Set(ids)} reloadKey={0} onClear={() => {}} onError={() => {}} />
  );
  const view = render(panel(["a"]));
  await waitFor(() => expect(screen.queryByRole("region", { name: "标签" })).toBeNull());
  view.rerender(panel(["a", "b"]));
  expect(await screen.findByRole("region", { name: "标签" })).toBeTruthy();
});

describe("选中一张图：自动标签未完成（#475）", () => {
  it.each<["unreadable" | "crashed", string]>([
    ["unreadable", "无法读取这张图"],
    ["crashed", "处理这张图时出错"],
  ])("写出未完成，原因在悬停提示；重试后这一行收起", async (failure, reason) => {
    const edits = backend({ ...detail({}), taggingFailure: failure }, detail({}));
    renderPanel();
    const line = await screen.findByText("自动标签未完成");
    const retry = screen.getByRole("button", { name: "重试" });
    expect(retry.classList.contains("is-warn")).toBe(true);
    expect(retry.querySelector("svg")).toBeNull();
    const icon = line.querySelector("svg.kubai-icon-triangle-alert");
    expect(icon?.getAttribute("width")).toBe("13");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(line.classList.contains("is-warn")).toBe(true);
    expect(await tipText(line)).toBe(reason);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await waitFor(() => expect(edits).toEqual([[{ kind: "retryTagging" }]]));
    await waitFor(() => expect(screen.queryByText("自动标签未完成")).toBeNull());
  });

  it("选着的图之后打标失败：收到图片变化的通知就补上这一行，不用重新选", async () => {
    let failure: "unreadable" | null = null;
    fakeBackend.typed({
      catalog_image_tags: NO_TAGS,
      image: () => ({ ...detail({}), taggingFailure: failure }),
    });
    const onError = () => {};
    const panel = (generation: number) => (
      <SelectionPanel
        libraryId="L1"
        selected={new Set(["img"])}
        onClear={() => {}}
        reloadKey={0}
        onError={onError}
        generation={generation}
      />
    );
    const view = render(panel(0));
    await ratingBox();
    expect(screen.queryByText("自动标签未完成")).toBeNull();
    failure = "unreadable";
    view.rerender(panel(1));
    expect(await screen.findByText("自动标签未完成")).toBeTruthy();
  });

  it("打完了的图没有这一行", async () => {
    backend(detail({}), detail({}));
    renderPanel();
    await ratingBox();
    expect(screen.queryByText("自动标签未完成")).toBeNull();
  });
});

describe("选中一张图：文件信息", () => {
  it("收进时间照词表写“收进”，不写“收集于”（GLOSSARY.md 收进时间）", async () => {
    backend(detail({}), detail({}));
    renderPanel();
    expect((await screen.findByText("收进")).tagName).toBe("DT");
    expect(document.querySelector(".insp-facts")!.textContent).not.toContain("收集");
  });

  it("没有作者标签时文件名是标题；来源只写网站名", async () => {
    const image = { ...detail({}), sourceLinks: ["https://www.example.com/works/1?from=home"] };
    backend(image, image);
    renderPanel();
    expect(await screen.findByRole("heading", { name: "img.png" })).toBeTruthy();
    const link = await screen.findByRole("link", { name: "example.com" });
    expect(link.getAttribute("href")).toBe("https://www.example.com/works/1?from=home");
  });
});

it.each(["pixiv:7", "pixiv:8", "eagle", "manual", "many", "failed", "none", "rejected", "deleted", "missing"])(
  "单图只在唯一匹配的作者旁显示画师页 %s",
  async (source) => {
    const tag = {
      id: "t",
      name: "很长的名字".repeat(30),
      namespace: "artist" as const,
      hasExternal: false,
      untranslated: false,
    };
    const entry = {
      tag,
      origins:
        source === "manual"
          ? [{ kind: "manual" as const }]
          : [{ kind: "source" as const, source: source === "many" ? "pixiv:7" : source, score: null }],
    };
    const image = {
      ...detail({}),
      pixivWorkId: source === "missing" ? undefined : "7",
      deletedAt: source === "deleted" ? 10 : null,
    };
    const fake = fakeBackend.typed({
      image,
      catalog_image_tags: () =>
        source === "failed"
          ? Promise.reject({ code: "cancelled" })
          : {
              image: {
                imageId: "img",
                tags: ["none", "rejected"].includes(source)
                  ? []
                  : source === "many"
                    ? [entry, { ...entry, tag: { ...tag, id: "second" } }]
                    : [entry],
                rejected: source === "rejected" ? [tag] : [],
              },
              identities: [],
            },
    });
    render(
      <ToastProvider>
        <ArtistJump section="browse" generation={0} navigate={() => {}} safe={false} status={status()}>
          <ArtistOrigin value={{ cardId: "c", viewKey: "v", current: () => true }}>
            <SelectionPanel
              libraryId="L1"
              selected={new Set(["img"])}
              onClear={() => {}}
              reloadKey={0}
              onError={() => {}}
            />
          </ArtistOrigin>
        </ArtistJump>
      </ToastProvider>,
    );
    await screen.findByText("img.png");
    if (["deleted", "missing"].includes(source)) expect(screen.queryByText("画师页")).toBeNull();
    else
      await waitFor(() =>
        expect(!!screen.getByRole("button", { name: "在订阅页查看这位画师" }).closest("dd")).toBe(source === "pixiv:7"),
      );
    expect(fake.calls("subscription_resolve_image_artist")).toHaveLength(0);
  },
);
