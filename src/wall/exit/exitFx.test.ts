import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  choosePeelDirection,
  createExitFx,
  deformPeelPoint,
  neighborEnvelope,
  parseCornerExponent,
  peelBendAt,
  peelLineAt,
  peelScale,
  renderCardSnapshotCanvas,
} from "./index";

type FakeGlRecord = {
  failQuad?: "vao" | 1 | 2;
  programs: Set<object>;
  texturesCreated: number;
  texturesDeleted: number;
  buffersCreated: number;
  buffersDeleted: number;
  vaosCreated: number;
  vaosDeleted: number;
  drawCalls: number;
  throwSecurityOnTex: boolean;
  lost: boolean;
};

function makeFakeGl(rec: FakeGlRecord): WebGL2RenderingContext {
  let nextId = 1;
  let buffer = 0;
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
    createProgram: () => {
      const program = { id: nextId++ };
      rec.programs.add(program);
      return program;
    },
    attachShader: noop,
    linkProgram: noop,
    getProgramParameter: () => true,
    deleteProgram: (p: object) => expect(rec.programs.delete(p)).toBe(true),
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    getAttribLocation: () => 0,
    createVertexArray: () => {
      if (rec.failQuad === "vao") return null;
      rec.vaosCreated++;
      return { id: nextId++ };
    },
    deleteVertexArray: () => {
      rec.vaosDeleted++;
    },
    bindVertexArray: noop,
    createBuffer: () => {
      if (++buffer === rec.failQuad) return null;
      rec.buffersCreated++;
      return { id: nextId++ };
    },
    deleteBuffer: () => {
      rec.buffersDeleted++;
    },
    bindBuffer: noop,
    bufferData: noop,
    enableVertexAttribArray: noop,
    vertexAttribPointer: noop,
    createTexture: () => {
      rec.texturesCreated++;
      return { id: nextId++ };
    },
    deleteTexture: () => {
      rec.texturesDeleted++;
    },
    bindTexture: noop,
    texParameteri: noop,
    pixelStorei: noop,
    texImage2D: (...args: unknown[]) => {
      if (rec.throwSecurityOnTex && args.length === 6) {
        throw new DOMException("Tainted canvas", "SecurityError");
      }
    },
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
    uniform2f: noop,
    uniform3f: noop,
    drawElements: () => {
      rec.drawCalls++;
    },
  } as unknown as WebGL2RenderingContext;
}

type Fake2DOp = { kind: string; args: unknown[]; filter?: string; alpha?: number; fillStyle?: string };

function makeFake2D(ops: Fake2DOp[]): CanvasRenderingContext2D {
  const ctx = {
    filter: "none",
    globalAlpha: 1,
    fillStyle: "",
    save: () => ops.push({ kind: "save", args: [] }),
    restore: () => {
      ctx.filter = "none";
      ctx.globalAlpha = 1;
      ops.push({ kind: "restore", args: [] });
    },
    scale: (...args: unknown[]) => ops.push({ kind: "scale", args }),
    beginPath: () => ops.push({ kind: "beginPath", args: [] }),
    closePath: () => ops.push({ kind: "closePath", args: [] }),
    rect: (...args: unknown[]) => ops.push({ kind: "rect", args }),
    moveTo: (...args: unknown[]) => ops.push({ kind: "moveTo", args }),
    lineTo: (...args: unknown[]) => ops.push({ kind: "lineTo", args }),
    clip: () => ops.push({ kind: "clip", args: [] }),
    fillRect: (...args: unknown[]) =>
      ops.push({
        kind: "fillRect",
        args,
        filter: ctx.filter,
        alpha: ctx.globalAlpha,
        fillStyle: String(ctx.fillStyle),
      }),
    drawImage: (...args: unknown[]) =>
      ops.push({ kind: "drawImage", args, filter: ctx.filter, alpha: ctx.globalAlpha }),
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

function makeFixture(count = 6) {
  const host = document.createElement("div");
  host.className = "wall-host";
  host.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 800);

  const scroller = document.createElement("div");
  scroller.className = "wall";
  scroller.setAttribute("data-wall-scroller", "");
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 800);

  const layer = document.createElement("div");
  layer.className = "wall-exit-layer";
  layer.setAttribute("aria-hidden", "true");

  const cards = new Map<string, HTMLElement>();
  for (let i = 0; i < count; i++) {
    const id = `c${i}`;
    const card = document.createElement("div");
    card.className = "card";
    card.dataset.wallItem = id;
    card.dataset.id = id;
    card.dataset.veiled = "false";
    const col = i % 3;
    const row = Math.floor(i / 3);
    const left = 40 + col * 260;
    const top = 20 + row * 320;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.width = "240px";
    card.style.height = "300px";
    card.style.borderRadius = "8px";
    card.getBoundingClientRect = () => new DOMRect(left, top, 240, 300);

    const img = document.createElement("img");
    img.crossOrigin = "anonymous";
    img.src = "https://example.invalid/thumbnail";
    Object.defineProperty(img, "complete", { value: true, configurable: true });
    Object.defineProperty(img, "naturalWidth", { value: 240, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 300, configurable: true });
    card.appendChild(img);
    scroller.appendChild(card);

    if (i === 0) {
      const badge = document.createElement("button");
      badge.className = "card-sources";
      badge.dataset.wallControl = id;
      badge.textContent = "2 处";
      badge.getBoundingClientRect = () => new DOMRect(left + 190, top + 270, 42, 22);
      scroller.appendChild(badge);
    }
    cards.set(id, card);
  }

  host.append(scroller, layer);
  document.body.appendChild(host);
  return { host, scroller, layer, cards };
}

describe("删除离场几何与物理参数（#181）", () => {
  it("尺寸缩放 k 相对 432×130 夹在 [0.6, 1.4]，连续圆角解析 superellipse(1.25)", () => {
    expect(peelScale(432, 130)).toBeCloseTo(1, 5);
    expect(peelScale(80, 80)).toBe(0.6);
    expect(peelScale(800, 800)).toBe(1.4);
    expect(parseCornerExponent("superellipse(1.25)")).toBeCloseTo(2 ** 1.25, 5);
    expect(parseCornerExponent("round")).toBe(2);
    expect(parseCornerExponent("")).toBe(2);
  });

  it("起撕方向默认右上角 normalize(-0.55, 1)，左侧边界或左侧触发自动镜像左上角", () => {
    const rightSide = choosePeelDirection({ x: 500, y: 20, width: 240, height: 300 }, 1000);
    expect(rightSide.dx).toBeLessThan(0);
    expect(rightSide.dy).toBeGreaterThan(0);
    expect(Math.hypot(rightSide.dx, rightSide.dy)).toBeCloseTo(1, 5);

    const nearLeft = choosePeelDirection({ x: 12, y: 20, width: 240, height: 300 }, 1000);
    expect(nearLeft.dx).toBeGreaterThan(0);
    expect(nearLeft.dx).toBeCloseTo(-rightSide.dx, 5);

    const leftTrigger = choosePeelDirection({ x: 400, y: 20, width: 240, height: 300 }, 1000, { side: "left" });
    expect(leftTrigger.dx).toBeGreaterThan(0);
  });

  it("折线、弯折角、圆柱+420px 大弧变形与邻居时间包络精确连续", () => {
    expect(peelLineAt(200, 0)).toBe(0);
    expect(peelLineAt(200, 0.62)).toBeCloseTo(200, 5);
    expect(peelBendAt(0)).toBeCloseTo(1.3, 5);
    expect(peelBendAt(0.62)).toBeCloseTo(1.8, 5);

    const dir = choosePeelDirection({ x: 400, y: 20, width: 240, height: 300 }, 1000);
    // 仍贴在墙上（u >= line）的点 z = 0 不动
    const stuck = deformPeelPoint(0, 300, dir.dx, dir.dy, dir.sMin, 40, 1.5);
    expect(stuck.z).toBe(0);
    // 揭起后弧长不变（相邻 1px 采样点 3D 距离保持 1px）
    const p1 = deformPeelPoint(240, 0, dir.dx, dir.dy, dir.sMin, 140, 1.6);
    const p2 = deformPeelPoint(240 + dir.dx, dir.dy, dir.dx, dir.dy, dir.sMin, 140, 1.6);
    expect(Math.hypot(p2.x - p1.x, p2.y - p1.y, p2.z - p1.z)).toBeCloseTo(1, 3);

    // 邻居包络在 0.62s 处严格连续等于 1.0，脱离后按 exp(-7*dt)*cos(26*dt) 回弹
    expect(neighborEnvelope(0)).toBe(0);
    expect(neighborEnvelope(620)).toBeCloseTo(1, 5);
    expect(neighborEnvelope(740)).toBeCloseTo(Math.exp(-7 * 0.12) * Math.cos(26 * 0.12), 5);
    expect(neighborEnvelope(1200)).toBe(0);
  });
});

describe("删除离场控制器与降级保护（#181）", () => {
  let glRec: FakeGlRecord;
  let glEnabled: boolean;
  let reducedMotion: boolean;
  let ops2d: Fake2DOp[];
  let rafQueue: FrameRequestCallback[];
  let nowMs: number;
  let origGetContext: typeof HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    vi.useFakeTimers();
    reducedMotion = false;
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => false,
    }));
    nowMs = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    rafQueue = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    glEnabled = true;
    glRec = {
      programs: new Set(),
      texturesCreated: 0,
      texturesDeleted: 0,
      buffersCreated: 0,
      buffersDeleted: 0,
      vaosCreated: 0,
      vaosDeleted: 0,
      drawCalls: 0,
      throwSecurityOnTex: false,
      lost: false,
    };
    ops2d = [];
    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
      if (kind === "2d") return makeFake2D(ops2d);
      if (kind === "webgl2") return glEnabled ? makeFakeGl(glRec) : null;
      return null;
    } as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const flushRaf = (advanceMs: number) => {
    nowMs += advanceMs;
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) cb(nowMs);
  };

  it("并发上限 3：前 3 张播 WebGL2 Peel 并预约 640ms 延迟重排，第 4 张起降级淡出", () => {
    const { host, scroller, layer } = makeFixture(6);
    const fx = createExitFx(layer, host);
    const scheduleReflow = vi.fn();

    expect(layer.childElementCount).toBe(0);
    expect(fx.stats().rafRunning).toBe(false);

    fx.play({
      ids: ["c0", "c1", "c2", "c3", "c4"],
      intent: "trash",
      scroller,
      scheduleReflow,
    });

    expect(fx.stats().activePeels).toBe(3);
    expect(fx.stats().activeFades).toBe(2);
    expect(fx.stats().rafRunning).toBe(true);
    expect(scheduleReflow).toHaveBeenCalledTimes(1);
    expect(scheduleReflow).toHaveBeenCalledWith(expect.objectContaining({ delay: 640, fill: "backwards" }));
    expect(layer.querySelector(".wall-exit-gl")).not.toBeNull();
    expect(layer.querySelectorAll(".wall-exit-fade")).toHaveLength(2);
    // 同步首帧已绘制
    expect(glRec.drawCalls).toBeGreaterThan(0);

    // 淡出卡片 260ms 后清理，Peel 1200ms 后全部清理并释放显存，空闲零子节点零 rAF
    vi.advanceTimersByTime(300);
    expect(fx.stats().activeFades).toBe(0);
    flushRaf(1250);
    expect(fx.stats()).toEqual({ activePeels: 0, activeFades: 0, activeNeighbors: 0, rafRunning: false });
    expect(layer.childElementCount).toBe(0);
    expect(glRec.texturesDeleted).toBe(glRec.texturesCreated);
    expect(glRec.buffersDeleted).toBeGreaterThanOrEqual(6);
    fx.dispose();
  });

  it("intent=purge 全部降级淡出不播 Peel，intent=restore / reducedNow / viewerOpen 完全跳过", () => {
    const { host, scroller, layer } = makeFixture(4);
    const fx = createExitFx(layer, host);
    const scheduleReflow = vi.fn();

    fx.play({ ids: ["c0"], intent: "restore", scroller, scheduleReflow });
    expect(layer.childElementCount).toBe(0);
    expect(scheduleReflow).not.toHaveBeenCalled();

    fx.play({ ids: ["c0"], intent: "trash", scroller, viewerOpen: true, scheduleReflow });
    expect(layer.childElementCount).toBe(0);

    reducedMotion = true;
    fx.play({ ids: ["c0"], intent: "trash", scroller, scheduleReflow });
    expect(layer.childElementCount).toBe(0);
    reducedMotion = false;

    fx.play({ ids: ["c0", "c1"], intent: "purge", scroller, scheduleReflow });
    expect(fx.stats().activePeels).toBe(0);
    expect(fx.stats().activeFades).toBe(2);
    expect(layer.querySelectorAll(".wall-exit-fade img")).toHaveLength(2);
    expect(ops2d).toHaveLength(0);
    expect(scheduleReflow).not.toHaveBeenCalled();

    vi.advanceTimersByTime(300);
    expect(layer.childElementCount).toBe(0);
    fx.dispose();
  });

  it("批量淡出共用一个计时器，撤销不影响同批其余卡片，遮蔽卡片只用安全画布", () => {
    const { host, scroller, layer } = makeFixture(5);
    scroller.querySelector<HTMLElement>('[data-wall-item="c1"]')!.dataset.veiled = "true";
    const fx = createExitFx(layer, host);
    const timers = vi.getTimerCount();
    fx.play({ ids: ["c0", "c1", "c2", "c3", "c4"], intent: "purge", scroller });
    expect(vi.getTimerCount() - timers).toBe(1);
    const canvas = layer.querySelector<HTMLCanvasElement>('[data-veiled="true"] canvas')!;
    expect(canvas.width).toBeGreaterThan(0);
    expect(layer.querySelector('[data-veiled="true"] img')).toBeNull();
    fx.cancel(["c0", "c1"]);
    expect(canvas.width).toBe(0);
    expect(fx.stats().activeFades).toBe(3);
    expect(layer.querySelector(".wall-exit-badge")).toBeNull();
    vi.advanceTimersByTime(300);
    expect(layer.childElementCount).toBe(0);
    fx.dispose();
  });

  it("安全模式 data-veiled 卡片快照严格施加 14px 模糊与 92% --veil 遮蔽，绝不露出原图", () => {
    const img = document.createElement("img");
    Object.defineProperty(img, "complete", { value: true });
    Object.defineProperty(img, "naturalWidth", { value: 200 });
    Object.defineProperty(img, "naturalHeight", { value: 200 });

    renderCardSnapshotCanvas({
      width: 240,
      height: 300,
      radius: 8,
      cornerExponent: 2,
      cardCss: "rgb(220, 219, 216)",
      veilCss: "rgb(43, 39, 71)",
      img,
      veiled: true,
      placeholderUrl: "data:image/png;base64,AAA",
    });

    const draw = ops2d.find((op) => op.kind === "drawImage");
    // 离屏快照默认按 2x 绘制，Canvas 2D filter 作用于 backing-store 像素，28px 对应 CSS 14px 模糊。
    expect(draw?.filter).toBe("blur(28px)");
    const veil = ops2d.find((op) => op.kind === "fillRect" && op.alpha === 0.92);
    expect(veil?.fillStyle).toBe("rgb(43, 39, 71)");
  });

  it.each(["vao", 1, 2] as const)("quad allocation %s fails: fade and release programs once", (part) => {
    const { host, scroller, layer } = makeFixture();
    const fx = createExitFx(layer, host);
    glRec.failQuad = part;
    fx.play({ ids: ["c0"], intent: "trash", scroller });
    expect(fx.stats()).toMatchObject({ activePeels: 0, activeFades: 1 });
    expect(glRec.programs.size).toBe(0);
    fx.dispose();
    fx.dispose();
  });

  it("没有 WebGL 时整批只探测一次，普通缩略图不栅格化", () => {
    glEnabled = false;
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    const { host, scroller, layer } = makeFixture(4);
    const fx = createExitFx(layer, host);
    fx.play({ ids: ["c0", "c1", "c2", "c3"], intent: "trash", scroller });
    expect(context.mock.calls.map(([kind]) => kind)).toEqual(["webgl2"]);
    expect(layer.querySelectorAll(".wall-exit-fade img")).toHaveLength(4);
    fx.dispose();
  });

  it("WebGL2 不可用、纹理 SecurityError 与 webglcontextlost 均优雅降级为淡出微缩", () => {
    const { host, scroller, layer } = makeFixture(4);
    const fx = createExitFx(layer, host);

    // 1. WebGL2 不可用
    glEnabled = false;
    fx.play({ ids: ["c0"], intent: "trash", scroller });
    expect(fx.stats().activePeels).toBe(0);
    expect(fx.stats().activeFades).toBe(1);
    fx.cancelAll();

    // 2. 纹理上传抛 SecurityError
    glEnabled = true;
    glRec.throwSecurityOnTex = true;
    expect(() => fx.play({ ids: ["c0"], intent: "trash", scroller })).not.toThrow();
    expect(fx.stats().activePeels).toBe(0);
    expect(fx.stats().activeFades).toBe(1);
    fx.cancelAll();

    // 3. 播放中触发 webglcontextlost
    glRec.throwSecurityOnTex = false;
    fx.play({ ids: ["c0", "c1"], intent: "trash", scroller });
    expect(fx.stats().activePeels).toBe(2);
    const glCanvas = layer.querySelector<HTMLCanvasElement>(".wall-exit-gl")!;
    glRec.lost = true;
    glCanvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    expect(fx.stats().activePeels).toBe(0);
    expect(fx.stats().activeFades).toBe(2);
    expect(fx.stats().activeNeighbors).toBe(0);
    fx.dispose();
  });

  it("邻居拉扯仅作用于未重排卡且结束/撤销清零；失败放回与 visibilitychange 立即中止释放", () => {
    const { host, scroller, layer, cards } = makeFixture(6);
    const fx = createExitFx(layer, host);

    fx.play({ ids: ["c1"], intent: "trash", scroller });
    // 模拟布局提交：c2 发生重排移动，c0 留在原地未重排
    cards.get("c2")!.style.left = "300px";

    flushRaf(300);
    expect(cards.get("c0")!.style.getPropertyValue("translate")).toMatch(/^-?[\d.]+px -?[\d.]+px$/);
    expect(cards.get("c0")!.style.transform).toBe("");
    expect(cards.get("c2")!.style.getPropertyValue("translate")).toBe("");

    // 后端失败放回 cancel(["c1"])：立即撤掉影子并清零邻居 translate
    fx.cancel(["c1"]);
    expect(cards.get("c0")!.style.getPropertyValue("translate")).toBe("");
    expect(layer.childElementCount).toBe(0);

    // visibilitychange 隐藏时立即中止全部演出
    fx.play({ ids: ["c0"], intent: "trash", scroller });
    expect(fx.stats().activePeels).toBe(1);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(fx.stats()).toEqual({ activePeels: 0, activeFades: 0, activeNeighbors: 0, rafRunning: false });
    expect(layer.childElementCount).toBe(0);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    fx.dispose();
  });
});
