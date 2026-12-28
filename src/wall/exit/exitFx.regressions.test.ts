import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appCss } from "../../test/appCss";
import { createExitFx } from "./index";
import { PeelGlRenderer } from "./peelGl";
import { buildOrderedMesh } from "./peelMesh";
import type { CardSnapshot, ExitTheme } from "./types";

type UniformCall = { name: string; x: number; y: number };
type DrawCall = { mode: number; count: number; type: number; offset: number };
type IndexUpload = { isUint32: boolean; length: number };

type InspectGlRecord = {
  uniform2fCalls: UniformCall[];
  drawCalls: DrawCall[];
  indexUploads: IndexUpload[];
  lost: boolean;
};

function makeInspectGl(rec: InspectGlRecord): WebGL2RenderingContext {
  let nextId = 1;
  const noop = () => {};
  return {
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    ARRAY_BUFFER: 34962,
    ELEMENT_ARRAY_BUFFER: 34963,
    STATIC_DRAW: 35044,
    FLOAT: 5126,
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    LINEAR: 9729,
    CLAMP_TO_EDGE: 33071,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441,
    RGBA: 6408,
    UNSIGNED_BYTE: 5121,
    UNSIGNED_SHORT: 5123,
    UNSIGNED_INT: 5125,
    TRIANGLES: 4,
    FRAMEBUFFER: 36160,
    COLOR_ATTACHMENT0: 36064,
    FRAMEBUFFER_COMPLETE: 36053,
    DEPTH_TEST: 2929,
    CULL_FACE: 2884,
    BLEND: 3042,
    FUNC_ADD: 32774,
    MAX: 32776,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 771,
    COLOR_BUFFER_BIT: 16384,
    isContextLost: () => rec.lost,
    createShader: () => ({ id: nextId++ }),
    shaderSource: noop,
    compileShader: noop,
    getShaderParameter: () => true,
    deleteShader: noop,
    createProgram: () => ({ id: nextId++ }),
    attachShader: noop,
    linkProgram: noop,
    getProgramParameter: () => true,
    deleteProgram: noop,
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    getAttribLocation: () => 0,
    createVertexArray: () => ({ id: nextId++ }),
    deleteVertexArray: noop,
    bindVertexArray: noop,
    createBuffer: () => ({ id: nextId++ }),
    deleteBuffer: noop,
    bindBuffer: noop,
    bufferData: (target: number, data: ArrayBufferView | null) => {
      if (target === 34963 && data) {
        rec.indexUploads.push({
          isUint32: data instanceof Uint32Array,
          length: data instanceof Uint32Array || data instanceof Uint16Array ? data.length : 0,
        });
      }
    },
    enableVertexAttribArray: noop,
    vertexAttribPointer: noop,
    createTexture: () => ({ id: nextId++ }),
    deleteTexture: noop,
    bindTexture: noop,
    texParameteri: noop,
    pixelStorei: noop,
    texImage2D: noop,
    createFramebuffer: () => ({ id: nextId++ }),
    deleteFramebuffer: noop,
    bindFramebuffer: noop,
    framebufferTexture2D: noop,
    checkFramebufferStatus: () => 36053,
    viewport: noop,
    disable: noop,
    enable: noop,
    blendEquation: noop,
    blendFunc: noop,
    clearColor: noop,
    clear: noop,
    useProgram: noop,
    activeTexture: noop,
    uniform1i: noop,
    uniform1f: noop,
    uniform2f: (loc: { name?: string } | null, x: number, y: number) => {
      if (loc?.name) rec.uniform2fCalls.push({ name: loc.name, x, y });
    },
    uniform3f: noop,
    drawElements: (mode: number, count: number, type: number, offset: number) => {
      rec.drawCalls.push({ mode, count, type, offset });
    },
  } as unknown as WebGL2RenderingContext;
}

function makeFake2D(): CanvasRenderingContext2D {
  const noop = () => {};
  return {
    filter: "none",
    globalAlpha: 1,
    fillStyle: "",
    save: noop,
    restore: noop,
    scale: noop,
    beginPath: noop,
    closePath: noop,
    rect: noop,
    moveTo: noop,
    lineTo: noop,
    clip: noop,
    fillRect: noop,
    drawImage: noop,
  } as unknown as CanvasRenderingContext2D;
}

function rectOf(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function buildWallDom() {
  const host = document.createElement("div");
  host.className = "wall-host";
  host.getBoundingClientRect = () => rectOf(0, 0, 1200, 900);

  const scroller = document.createElement("div");
  scroller.className = "wall";
  scroller.setAttribute("data-wall-scroller", "");
  scroller.getBoundingClientRect = () => rectOf(0, 0, 1200, 900);

  const layer = document.createElement("div");
  layer.className = "wall-exit-layer";

  host.appendChild(scroller);
  host.appendChild(layer);
  document.body.appendChild(host);

  const addCard = (
    id: string,
    left: number,
    top: number,
    width = 200,
    height = 180,
    badge?: { className: string; left: number; top: number; ariaChecked?: "true" | "false" },
  ) => {
    const el = document.createElement("div");
    el.dataset.wallItem = id;
    el.style.borderRadius = "10px";
    el.getBoundingClientRect = () => rectOf(left, top, width, height);
    scroller.appendChild(el);

    if (badge) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = badge.className;
      btn.dataset.wallControl = id;
      if (badge.ariaChecked) btn.setAttribute("aria-checked", badge.ariaChecked);
      btn.style.opacity = "1";
      btn.getBoundingClientRect = () => rectOf(badge.left, badge.top, 44, 22);
      scroller.appendChild(btn);
    }
    return el;
  };

  return { host, scroller, layer, addCard };
}

function cssBodiesMatching(predicate: (selectorPart: string) => boolean): string[] {
  const clean = appCss.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  for (const [, rawSel, body] of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const parts = rawSel.split(",").map((s) => s.trim());
    if (parts.some(predicate)) out.push(body);
  }
  return out;
}

function cssDeclares(predicate: (selectorPart: string) => boolean, prop: string, value: string): boolean {
  return cssBodiesMatching(predicate).some((body) =>
    body.split(";").some((decl) => {
      const [name, ...rest] = decl.split(":");
      return name.trim() === prop && rest.join(":").trim() === value;
    }),
  );
}

describe("exitFx PR #1222 评审回归验证", () => {
  let glRec: InspectGlRecord;
  let gl: WebGL2RenderingContext;
  let rafQueue: FrameRequestCallback[];
  let nowMs: number;

  beforeEach(() => {
    document.body.innerHTML = "";
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => false,
    }));
    glRec = { uniform2fCalls: [], drawCalls: [], indexUploads: [], lost: false };
    gl = makeInspectGl(glRec);
    rafQueue = [];
    nowMs = 1000;

    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (kind: string) {
      if (kind === "2d") return makeFake2D();
      if (kind === "webgl2") return gl;
      return null;
    } as unknown as HTMLCanvasElement["getContext"]);

    HTMLElement.prototype.animate = vi.fn(() => {
      return { cancel: vi.fn(), onfinish: null } as unknown as Animation;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("滚动后连续删除会补偿复用 track 的累计滚动偏移，fade 与角标不二次错位", () => {
    const { host, scroller, layer, addCard } = buildWallDom();
    addCard("c1", 20, 200);
    addCard("c2", 260, 260, 200, 180, { className: "card-sources", left: 416, top: 418 });

    const fx = createExitFx(layer, host);
    scroller.scrollTop = 0;
    fx.play({ ids: ["c1"], intent: "purge", scroller });

    const track = layer.querySelector<HTMLElement>(".wall-exit-track");
    expect(track).not.toBeNull();

    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    expect(track?.style.transform).toBe("translate3d(0, -100px, 0)");

    fx.play({ ids: ["c2"], intent: "purge", scroller });

    const fade1 = layer.querySelector<HTMLElement>('.wall-exit-fade[data-exit-id="c1"]');
    const fade2 = layer.querySelector<HTMLElement>('.wall-exit-fade[data-exit-id="c2"]');
    const badge2 = layer.querySelector<HTMLElement>(".wall-exit-badge");

    expect(fade1?.style.top).toBe("200px");
    // track 已 translate3d(0, -100px, 0)，新加入条目必须补偿 +100px，使屏幕视觉坐标仍精确等于 260 / 418。
    expect(fade2?.style.top).toBe("360px");
    expect(badge2?.style.top).toBe("518px");

    fx.dispose();
  });

  it("滚动后追加 WebGL2 Peel：新卡与既有卡坐标各自对齐、角标补偿偏移，且 webglcontextlost 降级位置无缝衔接", () => {
    const { host, scroller, layer, addCard } = buildWallDom();
    addCard("p1", 20, 120, 200, 180, { className: "card-count", left: 28, top: 128 });
    addCard("p2", 260, 240, 200, 180, { className: "card-check", left: 430, top: 248, ariaChecked: "true" });

    const fx = createExitFx(layer, host);
    scroller.scrollTop = 0;
    fx.play({ ids: ["p1"], intent: "trash", scroller });

    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    glRec.uniform2fCalls.length = 0;

    nowMs = 1050;
    fx.play({ ids: ["p2"], intent: "trash", scroller });

    // p2 的退场角标补偿 +100px，屏幕视觉坐标 348 - 100 = 248
    const p2Badge = layer.querySelector<HTMLElement>('.wall-exit-badge[data-wall-control="p2"]');
    expect(p2Badge?.style.top).toBe("348px");

    // 同步首帧绘制时：p1 按 scrollDy = 100 绘制在 y = 20，p2 按 scrollDy = 0 绘制在 y = 240
    const originsAt100 = glRec.uniform2fCalls.filter((c) => c.name === "u_cardOrigin");
    expect(originsAt100.some((c) => c.x === 20 && c.y === 20)).toBe(true);
    expect(originsAt100.some((c) => c.x === 260 && c.y === 240)).toBe(true);

    // 继续滚动至 160 并推一帧 rAF：p1 -> 120 - 160 = -40，p2 -> 240 - 60 = 180
    scroller.scrollTop = 160;
    scroller.dispatchEvent(new Event("scroll"));
    glRec.uniform2fCalls.length = 0;
    nowMs = 1100;
    const cb = rafQueue.shift();
    cb?.(nowMs);

    const originsAt160 = glRec.uniform2fCalls.filter((c) => c.name === "u_cardOrigin");
    expect(originsAt160.some((c) => c.x === 20 && c.y === -40)).toBe(true);
    expect(originsAt160.some((c) => c.x === 260 && c.y === 180)).toBe(true);

    // 在 scrollTop = 160 触发 webglcontextlost：降级 fade 在已平移 -160px 的 track 上须保持 -40 与 180 视觉位置
    const glCanvas = layer.querySelector("canvas.wall-exit-gl");
    expect(glCanvas).not.toBeNull();
    glRec.lost = true;
    glCanvas?.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));

    const fallback1 = layer.querySelector<HTMLElement>('.wall-exit-fade[data-exit-id="p1"]');
    const fallback2 = layer.querySelector<HTMLElement>('.wall-exit-fade[data-exit-id="p2"]');
    expect(fallback1?.style.top).toBe("120px"); // 120 - 160 = -40
    expect(fallback2?.style.top).toBe("340px"); // 340 - 160 = 180

    fx.dispose();
  });

  it("离场层 .wall-exit-track 内克隆的来源、张数、勾选角标完整保留原有胶囊样式与选中配色", () => {
    // 离场层在 .k-marks 外面：标记的样式不能挂在标记层或卡片的选择器下面，单写 .k-mark 才跟得过来。
    const mark = (s: string) => s === ".k-mark";
    const markIcon = (s: string) => s === ".k-mark > svg";
    const checked = (s: string) => s === 'button.k-mark.is-check[aria-checked="true"]';
    const matchesExitBadge = (s: string) => s === ".wall-exit-track > .wall-exit-badge" || s === ".wall-exit-badge";

    expect(cssDeclares(mark, "display", "inline-flex")).toBe(true);
    expect(cssDeclares(mark, "white-space", "nowrap")).toBe(true);
    expect(cssDeclares(mark, "width", "max-content")).toBe(true);
    expect(cssDeclares(mark, "min-width", "22px")).toBe(true);
    expect(cssDeclares(mark, "border-radius", "var(--r-pill)")).toBe(true);
    expect(cssDeclares(mark, "font-size", "12px")).toBe(true);
    expect(cssDeclares(mark, "background", "var(--mark-flat)")).toBe(true);
    expect(cssDeclares(markIcon, "flex", "none")).toBe(true);
    expect(cssDeclares(checked, "color", "var(--on-accent)")).toBe(true);
    expect(cssDeclares(checked, "background", "var(--accent)")).toBe(true);

    expect(cssDeclares(matchesExitBadge, "opacity", "1")).toBe(true);
    expect(cssDeclares(matchesExitBadge, "transform", "none")).toBe(true);
    expect(cssDeclares(matchesExitBadge, "transition", "none")).toBe(true);

    expect(cssDeclares((s) => s === ".wall-exit-track > .wall-exit-badge", "corner-shape", "round")).toBe(true);
  });

  it("同一帧两次贴纸绘制复用几何参数，上下文恢复后重建资源", () => {
    const { host, scroller, layer, addCard } = buildWallDom();
    addCard("a", 30, 40);
    addCard("b", 300, 40);
    const fx = createExitFx(layer, host);
    fx.play({ ids: ["a"], intent: "trash", scroller });
    expect(glRec.uniform2fCalls.filter((u) => u.name === "u_cardOrigin")).toHaveLength(3);
    const canvas = layer.querySelector(".wall-exit-gl")!;
    glRec.lost = true;
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    expect(fx.stats()).toMatchObject({ activeFades: 1, activePeels: 0, rafRunning: false });
    glRec.lost = false;
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    fx.play({ ids: ["b"], intent: "trash", scroller });
    expect(fx.stats()).toMatchObject({ activeFades: 1, activePeels: 1, rafRunning: true });
    fx.cancel(["a"]);
    expect(fx.stats().activePeels).toBe(1);
    fx.dispose();
    expect(layer.childElementCount).toBe(0);
  });

  it("大尺寸竖图（> 65,535 顶点但 < 393,210 索引）上传 Uint32Array 且主体与落影 drawElements 均使用 UNSIGNED_INT", () => {
    // 781 x 2030.6 + 6px 模切边 -> 159x409 格 = 65,600 顶点 (> 65,535)，390,186 索引 (< 65,535 * 6 = 393,210)
    const dir = { dx: -0.48, dy: 0.87, sMin: 0, sMax: 1000, reach: 1000, spinSign: 1 as const };
    const tallMesh = buildOrderedMesh(gl, 781, 2030.6, 6, dir, 0);
    expect(tallMesh).not.toBeNull();
    expect(tallMesh?.indexCount).toBe(390186);
    expect(glRec.indexUploads.at(-1)?.isUint32).toBe(true);

    const layer = document.createElement("div");
    document.body.appendChild(layer);
    const snapCanvas = document.createElement("canvas");
    snapCanvas.width = 40;
    snapCanvas.height = 100;

    const snapshot: CardSnapshot = {
      id: "tall-card",
      x: 10,
      y: 20,
      width: 781,
      height: 2030.6,
      radius: 10,
      cornerExponent: 1.25,
      veiled: false,
      canvas: snapCanvas,
      badges: [],
    };
    const theme: ExitTheme = {
      dark: false,
      surfaceRgb: [1, 0.99, 0.97],
      cardCss: "#ece9e2",
      veilCss: "#f5f2eb",
    };

    const renderer = new PeelGlRenderer(() => {});
    const added = renderer.addCard({
      layer,
      snapshot,
      theme,
      hostWidth: 1000,
      startedAt: 1000,
      baseScrollTop: 0,
    });
    expect(added).not.toBeNull();

    glRec.drawCalls.length = 0;
    renderer.render(1050, 1000, 900, 0);

    const cardDraws = glRec.drawCalls.filter((d) => d.count === added?.cardMesh.indexCount);
    const shadowDraws = glRec.drawCalls.filter((d) => d.count === added?.shadowMesh.indexCount);
    expect(cardDraws.length).toBe(2); // 仍贴着部分 (pass 0) + 翻起面 (pass 1)
    expect(shadowDraws.length).toBe(1);
    for (const d of cardDraws) expect(d.type).toBe(gl.UNSIGNED_INT);
    for (const d of shadowDraws) expect(d.type).toBe(gl.UNSIGNED_INT);

    // 常规尺寸卡片仍使用 Uint16Array + UNSIGNED_SHORT
    const smallSnap: CardSnapshot = { ...snapshot, id: "small-card", width: 200, height: 160 };
    const smallAdded = renderer.addCard({
      layer,
      snapshot: smallSnap,
      theme,
      hostWidth: 1000,
      startedAt: 1000,
      baseScrollTop: 0,
    });
    expect(smallAdded).not.toBeNull();
    glRec.drawCalls.length = 0;
    renderer.render(1050, 1000, 900, 0);
    const smallCardDraws = glRec.drawCalls.filter((d) => d.count === smallAdded?.cardMesh.indexCount);
    const smallShadowDraws = glRec.drawCalls.filter((d) => d.count === smallAdded?.shadowMesh.indexCount);
    expect(smallCardDraws.length).toBe(2);
    expect(smallShadowDraws.length).toBe(1);
    for (const d of smallCardDraws) expect(d.type).toBe(gl.UNSIGNED_SHORT);
    for (const d of smallShadowDraws) expect(d.type).toBe(gl.UNSIGNED_SHORT);

    renderer.dispose();
  });
});
