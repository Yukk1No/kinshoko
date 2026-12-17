// 单复用 WebGL2 画布驱动的 5px 网格 3D Peel 渲染器（#181）。
// 无 depth buffer：每个贴纸网格按格子中心投影 u 降序（由固定端向自由端）构建索引，单 draw call 无缝绘制。
import {
  choosePeelDirection,
  clamp,
  computeReleaseKinematics,
  peelBendAt,
  peelLineAt,
  type PeelDirection,
  type ReleaseKinematics,
} from "./geometry";
import {
  activateProgram,
  buildOrderedMesh,
  buildUnitQuad,
  deleteMeshBuffers,
  ensureShadowFbo,
  linkProgram,
  releaseShadowFbo,
  type CompiledProgram,
  type MeshBuffers,
  type ShadowFbo,
} from "./peelMesh";
import {
  CARD_FS,
  CARD_VS,
  GLUE_FS,
  GLUE_VS,
  SHADOW_BLIT_FS,
  SHADOW_BLIT_VS,
  SHADOW_FS,
  SHADOW_VS,
} from "./peelShaders";
import {
  DIE_CUT_PX,
  PEEL_GLUE_FADE_MS,
  PEEL_RELEASE_MS,
  PEEL_TOTAL_MS,
  type CardSnapshot,
  type ExitTheme,
  type ExitTriggerHint,
} from "./types";

export type ActivePeelCard = {
  id: string;
  snapshot: CardSnapshot;
  startedAt: number;
  dir: PeelDirection;
  kinematics: ReleaseKinematics;
  theme: ExitTheme;
  texture: WebGLTexture;
  cardMesh: MeshBuffers;
  shadowMesh: MeshBuffers;
  /** 本张卡启动时滚动容器的 scrollTop，支持播放中滚动不漂移。 */
  baseScrollTop: number;
};

const SHADOW_PAD_PX = DIE_CUT_PX + 26;

const GLUE_UNIFORMS = [
  "u_viewport",
  "u_cardOrigin",
  "u_cardSize",
  "u_dir",
  "u_sMin",
  "u_radius",
  "u_cornerN",
  "u_line",
  "u_released",
  "u_glueFade",
  "u_dark",
] as const;

const SHADOW_UNIFORMS = [
  "u_viewport",
  "u_cardOrigin",
  "u_cardSize",
  "u_dir",
  "u_sMin",
  "u_line",
  "u_bend",
  "u_released",
  "u_centroid",
  "u_rot",
  "u_flyOffset",
  "u_radius",
  "u_cornerN",
  "u_opacity",
  "u_dark",
] as const;

const CARD_UNIFORMS = [...SHADOW_UNIFORMS, "u_pass", "u_tex", "u_backColor"] as const;

type FrameKinematics = {
  cssW: number;
  cssH: number;
  originX: number;
  originY: number;
  line: number;
  bend: number;
  released: number;
  rot: number;
  flyX: number;
  flyY: number;
  flyZ: number;
  opacity: number;
  glueFade: number;
  dark: number;
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * 单复用 WebGL2 上下文与 Peel 贴纸渲染器。
 * 播完或中止后自动卸载 canvas 并释放全部单卡显存资源（buffer 与 texture），空闲零占用。
 */
export class PeelGlRenderer {
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private contextLost = false;
  private glueProg: CompiledProgram | null = null;
  private shadowProg: CompiledProgram | null = null;
  private shadowBlitProg: CompiledProgram | null = null;
  private cardProg: CompiledProgram | null = null;
  private unitQuad: MeshBuffers | null = null;
  private shadowFbo: ShadowFbo | null = null;
  private cards = new Map<string, ActivePeelCard>();
  private onContextLost: () => void;
  private lostHandler: ((e: Event) => void) | null = null;
  private restoredHandler: (() => void) | null = null;

  constructor(onContextLost: () => void) {
    this.onContextLost = onContextLost;
  }

  get size(): number {
    return this.cards.size;
  }

  private ensureContext(): WebGL2RenderingContext | null {
    if (this.contextLost) return null;
    if (this.gl && this.cardProg && this.glueProg && this.shadowProg && this.unitQuad) {
      return this.gl;
    }
    const canvas = this.canvas ?? document.createElement("canvas");
    canvas.className = "wall-exit-gl";
    canvas.setAttribute("aria-hidden", "true");
    if (!this.canvas) {
      this.canvas = canvas;
      this.lostHandler = (e) => {
        e.preventDefault();
        this.contextLost = true;
        this.shadowFbo = null;
        this.onContextLost();
      };
      this.restoredHandler = () => {
        this.contextLost = false;
        this.gl = null;
        this.glueProg = null;
        this.shadowProg = null;
        this.shadowBlitProg = null;
        this.cardProg = null;
        this.unitQuad = null;
      };
      canvas.addEventListener("webglcontextlost", this.lostHandler);
      canvas.addEventListener("webglcontextrestored", this.restoredHandler);
    }

    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: false,
      });
    } catch {
      return null;
    }
    if (!gl || gl.isContextLost()) return null;

    const glueProg = linkProgram(gl, GLUE_VS, GLUE_FS, GLUE_UNIFORMS);
    const shadowProg = linkProgram(gl, SHADOW_VS, SHADOW_FS, SHADOW_UNIFORMS);
    const shadowBlitProg = linkProgram(gl, SHADOW_BLIT_VS, SHADOW_BLIT_FS, ["u_shadowTex"]);
    const cardProg = linkProgram(gl, CARD_VS, CARD_FS, CARD_UNIFORMS);
    if (!glueProg || !shadowProg || !shadowBlitProg || !cardProg) {
      if (glueProg) gl.deleteProgram(glueProg.program);
      if (shadowProg) gl.deleteProgram(shadowProg.program);
      if (shadowBlitProg) gl.deleteProgram(shadowBlitProg.program);
      if (cardProg) gl.deleteProgram(cardProg.program);
      return null;
    }

    const unitQuad = buildUnitQuad(gl, gl.getAttribLocation(glueProg.program, "a_unit"));
    if (!unitQuad) {
      for (const { program } of [glueProg, shadowProg, shadowBlitProg, cardProg]) gl.deleteProgram(program);
      return null;
    }

    this.gl = gl;
    this.glueProg = glueProg;
    this.shadowProg = shadowProg;
    this.shadowBlitProg = shadowBlitProg;
    this.cardProg = cardProg;
    this.unitQuad = unitQuad;
    return gl;
  }

  /**
   * 尝试将一张卡片加入 WebGL2 Peel 演出。若 WebGL2 不可用或纹理上传因跨域 `SecurityError` 失败，
   * 返回 `null` 供调用方立即优雅降级为淡出微缩，绝不抛未捕获异常。
   */
  addCard({
    layer,
    snapshot,
    theme,
    hostWidth,
    startedAt,
    baseScrollTop,
    trigger,
  }: {
    layer: HTMLElement;
    snapshot: CardSnapshot;
    theme: ExitTheme;
    hostWidth: number;
    startedAt: number;
    baseScrollTop: number;
    trigger?: ExitTriggerHint | null;
  }): ActivePeelCard | null {
    const gl = this.ensureContext();
    if (!gl || !this.cardProg || !this.shadowProg || !this.canvas) return null;

    if (this.cards.has(snapshot.id)) {
      this.removeCard(snapshot.id);
    }

    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, snapshot.canvas);
    } catch {
      gl.deleteTexture(texture);
      return null;
    }

    const dir = choosePeelDirection(snapshot, hostWidth, trigger);
    const kinematics = computeReleaseKinematics(snapshot.width, snapshot.height, dir);
    const cardAttr = gl.getAttribLocation(this.cardProg.program, "a_local");
    const shadowAttr = gl.getAttribLocation(this.shadowProg.program, "a_local");
    const cardMesh = buildOrderedMesh(gl, snapshot.width, snapshot.height, DIE_CUT_PX, dir, cardAttr);
    const shadowMesh = buildOrderedMesh(gl, snapshot.width, snapshot.height, SHADOW_PAD_PX, dir, shadowAttr);
    if (!cardMesh || !shadowMesh) {
      gl.deleteTexture(texture);
      if (cardMesh) deleteMeshBuffers(gl, cardMesh);
      if (shadowMesh) deleteMeshBuffers(gl, shadowMesh);
      return null;
    }

    if (this.canvas.parentElement !== layer) {
      layer.appendChild(this.canvas);
    }

    const entry: ActivePeelCard = {
      id: snapshot.id,
      snapshot,
      startedAt,
      dir,
      kinematics,
      theme,
      texture,
      cardMesh,
      shadowMesh,
      baseScrollTop,
    };
    this.cards.set(snapshot.id, entry);
    return entry;
  }

  /** 渲染一帧全部活跃 Peel 卡片，自动清理已播完（>= 1.2s）的卡片并释放显存。返回是否仍有活跃卡片。 */
  render(now: number, hostWidth: number, hostHeight: number, currentScrollTop: number): boolean {
    const gl = this.gl;
    if (!gl || !this.canvas || this.contextLost || gl.isContextLost()) return false;
    if (!this.cards.size) {
      this.detachIdleCanvas();
      return false;
    }

    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    const cssW = Math.max(1, hostWidth);
    const cssH = Math.max(1, hostHeight);
    const pxW = Math.max(1, Math.round(cssW * dpr));
    const pxH = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) {
      this.canvas.width = pxW;
      this.canvas.height = pxH;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, pxW, pxH);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const finished: string[] = [];
    for (const card of this.cards.values()) {
      const elapsedMs = now - card.startedAt;
      if (elapsedMs >= PEEL_TOTAL_MS) {
        finished.push(card.id);
        continue;
      }
      this.drawCard(gl, card, elapsedMs, cssW, cssH, pxW, pxH, currentScrollTop);
    }

    for (const id of finished) this.removeCard(id);
    if (!this.cards.size) {
      this.detachIdleCanvas();
      return false;
    }
    return true;
  }

  private evalFrame(
    card: ActivePeelCard,
    elapsedMs: number,
    cssW: number,
    cssH: number,
    currentScrollTop: number,
  ): FrameKinematics {
    const tSec = Math.max(0, elapsedMs / 1000);
    const releaseSec = PEEL_RELEASE_MS / 1000;
    const released = tSec >= releaseSec ? 1 : 0;
    const line = peelLineAt(card.dir.reach, Math.min(tSec, releaseSec));
    const bend = peelBendAt(Math.min(tSec, releaseSec));
    const scrollDy = currentScrollTop - card.baseScrollTop;
    let rot = 0;
    let flyX = 0;
    let flyY = 0;
    let flyZ = 0;
    let opacity = 1;
    let glueFade = 1;
    if (released > 0.5) {
      const dt = tSec - releaseSec;
      const g = (1 - Math.exp(-5 * dt)) / 5;
      flyX = card.kinematics.vx * g;
      flyY = card.kinematics.vy * g + (1500 / 5) * (dt - g);
      flyZ = card.kinematics.vz * g;
      rot = card.dir.spinSign * 2.4 * g;
      opacity = 1 - smoothstep(0.3, 0.55, dt);
      glueFade = 1 - clamp(dt / (PEEL_GLUE_FADE_MS / 1000), 0, 1);
    }
    return {
      cssW,
      cssH,
      originX: card.snapshot.x,
      originY: card.snapshot.y - scrollDy,
      line,
      bend,
      released,
      rot,
      flyX,
      flyY,
      flyZ,
      opacity,
      glueFade,
      dark: card.theme.dark ? 1 : 0,
    };
  }

  private bindMotionUniforms(prog: CompiledProgram, card: ActivePeelCard, f: FrameKinematics): void {
    const gl = this.gl!;
    const u = prog.uniforms;
    gl.uniform2f(u.u_viewport, f.cssW, f.cssH);
    gl.uniform2f(u.u_cardOrigin, f.originX, f.originY);
    gl.uniform2f(u.u_cardSize, card.snapshot.width, card.snapshot.height);
    gl.uniform2f(u.u_dir, card.dir.dx, card.dir.dy);
    gl.uniform1f(u.u_sMin, card.dir.sMin);
    gl.uniform1f(u.u_line, f.line);
    gl.uniform1f(u.u_bend, f.bend);
    gl.uniform1f(u.u_released, f.released);
    gl.uniform3f(u.u_centroid, card.kinematics.centroidX, card.kinematics.centroidY, card.kinematics.centroidZ);
    gl.uniform1f(u.u_rot, f.rot);
    gl.uniform3f(u.u_flyOffset, f.flyX, f.flyY, f.flyZ);
    gl.uniform1f(u.u_radius, card.snapshot.radius);
    gl.uniform1f(u.u_cornerN, card.snapshot.cornerExponent);
    gl.uniform1f(u.u_opacity, f.opacity);
    gl.uniform1f(u.u_dark, f.dark);
  }

  private drawCard(
    gl: WebGL2RenderingContext,
    card: ActivePeelCard,
    elapsedMs: number,
    cssW: number,
    cssH: number,
    pxW: number,
    pxH: number,
    currentScrollTop: number,
  ): void {
    const { glueProg, shadowProg, shadowBlitProg, cardProg, unitQuad } = this;
    if (!glueProg || !shadowProg || !shadowBlitProg || !cardProg || !unitQuad) return;
    const f = this.evalFrame(card, elapsedMs, cssW, cssH, currentScrollTop);

    // 1. 残留背胶
    if (f.glueFade > 0.001) {
      activateProgram(gl, glueProg.program);
      const u = glueProg.uniforms;
      gl.uniform2f(u.u_viewport, f.cssW, f.cssH);
      gl.uniform2f(u.u_cardOrigin, f.originX, f.originY);
      gl.uniform2f(u.u_cardSize, card.snapshot.width, card.snapshot.height);
      gl.uniform2f(u.u_dir, card.dir.dx, card.dir.dy);
      gl.uniform1f(u.u_sMin, card.dir.sMin);
      gl.uniform1f(u.u_radius, card.snapshot.radius);
      gl.uniform1f(u.u_cornerN, card.snapshot.cornerExponent);
      gl.uniform1f(u.u_line, f.line);
      gl.uniform1f(u.u_released, f.released);
      gl.uniform1f(u.u_glueFade, f.glueFade);
      gl.uniform1f(u.u_dark, f.dark);
      gl.bindVertexArray(unitQuad.vao);
      gl.drawElements(gl.TRIANGLES, unitQuad.indexCount, unitQuad.indexType, 0);
    }

    // 2. 仍贴着的部分（脱离前）
    if (f.released < 0.5) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, card.texture);
      activateProgram(gl, cardProg.program);
      this.bindMotionUniforms(cardProg, card, f);
      gl.uniform1i(cardProg.uniforms.u_tex, 0);
      gl.uniform3f(
        cardProg.uniforms.u_backColor,
        card.theme.surfaceRgb[0],
        card.theme.surfaceRgb[1],
        card.theme.surfaceRgb[2],
      );
      gl.uniform1f(cardProg.uniforms.u_pass, 0);
      gl.bindVertexArray(card.cardMesh.vao);
      gl.drawElements(gl.TRIANGLES, card.cardMesh.indexCount, card.cardMesh.indexType, 0);
    }

    // 3. 屏幕落影（通过 FBO MAX 去重，落在仍贴着的部分与背景之上、翻起面之下）
    if (f.opacity > 0.001) {
      const halfW = Math.max(1, Math.round(pxW * 0.5));
      const halfH = Math.max(1, Math.round(pxH * 0.5));
      this.shadowFbo = ensureShadowFbo(gl, this.shadowFbo, halfW, halfH);
      const sf = this.shadowFbo;

      if (sf) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sf.fbo);
        gl.viewport(0, 0, halfW, halfH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.blendEquation(gl.MAX);
        gl.blendFunc(gl.ONE, gl.ONE);
      }

      activateProgram(gl, shadowProg.program);
      this.bindMotionUniforms(shadowProg, card, f);
      gl.bindVertexArray(card.shadowMesh.vao);
      gl.drawElements(gl.TRIANGLES, card.shadowMesh.indexCount, card.shadowMesh.indexType, 0);

      if (sf) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, pxW, pxH);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        activateProgram(gl, shadowBlitProg.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sf.tex);
        gl.uniform1i(shadowBlitProg.uniforms.u_shadowTex, 0);
        gl.bindVertexArray(unitQuad.vao);
        gl.drawElements(gl.TRIANGLES, unitQuad.indexCount, unitQuad.indexType, 0);
      }
    }

    // 4. 翻起面（由固定端向自由端画格子，无需 depth buffer）
    if (f.opacity > 0.001) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, card.texture);
      activateProgram(gl, cardProg.program);
      this.bindMotionUniforms(cardProg, card, f);
      gl.uniform1i(cardProg.uniforms.u_tex, 0);
      gl.uniform3f(
        cardProg.uniforms.u_backColor,
        card.theme.surfaceRgb[0],
        card.theme.surfaceRgb[1],
        card.theme.surfaceRgb[2],
      );
      gl.uniform1f(cardProg.uniforms.u_pass, 1);
      gl.bindVertexArray(card.cardMesh.vao);
      gl.drawElements(gl.TRIANGLES, card.cardMesh.indexCount, card.cardMesh.indexType, 0);
    }

    gl.bindVertexArray(null);
  }

  removeCard(id: string): void {
    const entry = this.cards.get(id);
    if (!entry) return;
    this.cards.delete(id);
    if (this.gl && !this.contextLost && !this.gl.isContextLost()) {
      this.gl.deleteTexture(entry.texture);
      deleteMeshBuffers(this.gl, entry.cardMesh);
      deleteMeshBuffers(this.gl, entry.shadowMesh);
    }
    entry.snapshot.canvas.width = 0;
    entry.snapshot.canvas.height = 0;
    if (!this.cards.size) this.detachIdleCanvas();
  }

  drainSnapshotsForFallback(): { snapshot: CardSnapshot; baseScrollTop: number }[] {
    const drained = [...this.cards.values()].map((entry) => ({
      snapshot: entry.snapshot,
      baseScrollTop: entry.baseScrollTop,
    }));
    this.cards.clear();
    this.detachIdleCanvas();
    return drained;
  }

  clear(): void {
    for (const id of [...this.cards.keys()]) this.removeCard(id);
    this.detachIdleCanvas();
  }

  dispose(): void {
    this.clear();
    if (this.gl && !this.contextLost && !this.gl.isContextLost()) {
      releaseShadowFbo(this.gl, this.shadowFbo);
      this.shadowFbo = null;
      if (this.unitQuad) deleteMeshBuffers(this.gl, this.unitQuad);
      if (this.glueProg) this.gl.deleteProgram(this.glueProg.program);
      if (this.shadowProg) this.gl.deleteProgram(this.shadowProg.program);
      if (this.shadowBlitProg) this.gl.deleteProgram(this.shadowBlitProg.program);
      if (this.cardProg) this.gl.deleteProgram(this.cardProg.program);
    }
    if (this.canvas) {
      if (this.lostHandler) this.canvas.removeEventListener("webglcontextlost", this.lostHandler);
      if (this.restoredHandler) this.canvas.removeEventListener("webglcontextrestored", this.restoredHandler);
      this.canvas.remove();
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
    this.canvas = null;
    this.gl = null;
    this.glueProg = null;
    this.shadowProg = null;
    this.shadowBlitProg = null;
    this.cardProg = null;
    this.unitQuad = null;
    this.lostHandler = null;
    this.restoredHandler = null;
  }

  private detachIdleCanvas(): void {
    if (this.gl && !this.contextLost && !this.gl.isContextLost()) {
      releaseShadowFbo(this.gl, this.shadowFbo);
      this.shadowFbo = null;
    }
    if (this.canvas?.parentElement) this.canvas.remove();
  }
}
