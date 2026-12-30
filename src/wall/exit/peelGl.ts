import * as geometry from "./geometry";
import * as mesh from "./peelMesh";
import * as shader from "./peelShaders";
import * as exit from "./types";

type Scene = { layer: HTMLElement; theme: exit.ExitTheme; hostWidth: number; trigger?: exit.ExitTriggerHint | null };
type Start = Scene & { snapshot: exit.CardSnapshot; startedAt: number; baseScrollTop: number };
export type ActivePeelCard = NonNullable<ReturnType<PeelGlRenderer["addCard"]>>;

const common = "u_viewport u_cardOrigin u_cardSize u_dir u_sMin u_line u_released u_radius u_cornerN u_dark";
const moving = common + " u_bend u_centroid u_rot u_flyOffset u_opacity";

// Publish only a complete set of programs. Both failed setup and disposal own the same cleanup.
function initialize(canvas: HTMLCanvasElement) {
  let gl;
  try {
    gl = canvas.getContext("webgl2", { antialias: true, depth: false });
  } catch {
    return null;
  }
  if (!gl || gl.isContextLost()) return null;
  const glue = mesh.linkProgram(gl, shader.GLUE_VS, shader.GLUE_FS, (common + " u_glueFade").split(" "));
  const shadow = mesh.linkProgram(gl, shader.SHADOW_VS, shader.SHADOW_FS, moving.split(" "));
  const blit = mesh.linkProgram(gl, shader.SHADOW_BLIT_VS, shader.SHADOW_BLIT_FS, ["u_shadowTex"]);
  const card = mesh.linkProgram(gl, shader.CARD_VS, shader.CARD_FS, (moving + " u_pass u_tex u_backColor").split(" "));
  const quad = glue && shadow && blit && card && mesh.buildUnitQuad(gl, gl.getAttribLocation(glue.program, "a_unit"));
  const dispose = () => {
    for (const p of [glue, shadow, blit, card]) if (p) gl.deleteProgram(p.program);
    if (quad) mesh.deleteMeshBuffers(gl, quad);
  };
  if (!quad || !glue || !shadow || !blit || !card) {
    dispose();
    return null;
  }
  gl.enable(gl.BLEND);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const faceAttr = gl.getAttribLocation(card.program, "a_local");
  const shadowAttr = gl.getAttribLocation(shadow.program, "a_local");
  return { gl, glue, shadow, blit, card, quad, faceAttr, shadowAttr, dispose };
}

const pixels = (value: number) => Math.max(1, Math.round(value));
export class PeelGlRenderer {
  private canvas = document.createElement("canvas");
  private gpu: ReturnType<typeof initialize> = null;
  private fbo: mesh.ShadowFbo | null = null;
  private cards = new Map<string, ActivePeelCard>();
  private lost = false;
  readonly events = new AbortController();

  constructor(onLost: (cards: ActivePeelCard[]) => void) {
    const { canvas, events } = this;
    canvas.className = "wall-exit-gl";
    canvas.ariaHidden = "true";
    const lose = (e: Event) => {
      e.preventDefault();
      this.lost = true;
      this.gpu = this.fbo = null;
      const drained = [...this.cards.values()];
      this.cards.clear();
      canvas.remove();
      onLost(drained);
    };
    canvas.addEventListener("webglcontextlost", lose, events);
    canvas.addEventListener("webglcontextrestored", () => (this.lost = false), events);
  }
  get size() {
    return this.cards.size;
  }
  ensureContext() {
    return !this.lost && !!(this.gpu ??= initialize(this.canvas));
  }

  addCard({ layer, snapshot, theme, hostWidth, trigger, startedAt, baseScrollTop }: Start) {
    if (!this.ensureContext()) return null;
    const { gl, faceAttr, shadowAttr } = this.gpu!;
    const { id, width, height } = snapshot;
    this.removeCard(id);
    const texture = gl.createTexture();
    if (!texture) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, snapshot.canvas);
    } catch {
      gl.deleteTexture(texture);
      return null;
    }
    const dir = geometry.choosePeelDirection(snapshot, hostWidth, trigger);
    const cardMesh = mesh.buildOrderedMesh(gl, width, height, exit.DIE_CUT_PX, dir, faceAttr);
    const shadowMesh = mesh.buildOrderedMesh(gl, width, height, exit.DIE_CUT_PX + 26, dir, shadowAttr);
    if (!cardMesh || !shadowMesh) {
      gl.deleteTexture(texture);
      if (cardMesh) mesh.deleteMeshBuffers(gl, cardMesh);
      if (shadowMesh) mesh.deleteMeshBuffers(gl, shadowMesh);
      return null;
    }
    const kinematics = geometry.computeReleaseKinematics(width, height, dir);
    const entry = { snapshot, theme, startedAt, baseScrollTop, dir, kinematics, texture, cardMesh, shadowMesh };
    this.cards.set(id, entry);
    if (this.canvas.parentElement !== layer) layer.append(this.canvas);
    return entry;
  }

  render(now: number, width: number, height: number, scroll: number) {
    const { gpu, canvas } = this;
    if (!gpu || gpu.gl.isContextLost() || !this.size) return false;
    const { gl } = gpu;
    const dpr = geometry.clamp(window.devicePixelRatio, 1, 3);
    width = Math.max(1, width);
    height = Math.max(1, height);
    const w = pixels(width * dpr);
    const h = pixels(height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const [id, entry] of this.cards) {
      const ms = Math.max(0, now - entry.startedAt);
      if (ms >= exit.PEEL_TOTAL_MS) this.removeCard(id);
      else this.draw(entry, ms, width, height, scroll);
    }
    gl.bindVertexArray(null);
    return !!this.size;
  }

  private draw(entry: ActivePeelCard, ms: number, width: number, height: number, scroll: number) {
    const { gl, glue, card, shadow, blit, quad } = this.gpu!;
    const { snapshot: s, dir, kinematics: k, theme, baseScrollTop } = entry;
    const t = Math.min(ms, exit.PEEL_RELEASE_MS) / 1000;
    const line = geometry.peelLineAt(dir.reach, t);
    const bend = geometry.peelBendAt(t);
    const released = ms >= exit.PEEL_RELEASE_MS;
    const dt = Math.max(0, ms - exit.PEEL_RELEASE_MS) / 1000;
    const g = (1 - Math.exp(-5 * dt)) / 5;
    const fade = geometry.clamp((dt - 0.3) / 0.25, 0, 1);
    const opacity = 1 - fade * fade * (3 - 2 * fade);
    const glueFade = 1 - (dt * 1000) / exit.PEEL_GLUE_FADE_MS;

    function draw(buffers: mesh.MeshBuffers) {
      gl.bindVertexArray(buffers.vao);
      gl.drawElements(gl.TRIANGLES, buffers.indexCount, buffers.indexType, 0);
    }
    function bind(program: mesh.CompiledProgram) {
      mesh.activateProgram(gl, program.program);
      const u = program.uniforms;
      gl.uniform2f(u.u_viewport, width, height);
      gl.uniform2f(u.u_cardOrigin, s.x, s.y - (scroll - baseScrollTop));
      gl.uniform2f(u.u_cardSize, s.width, s.height);
      gl.uniform2f(u.u_dir, dir.dx, dir.dy);
      gl.uniform1f(u.u_sMin, dir.sMin);
      gl.uniform1f(u.u_line, line);
      gl.uniform1f(u.u_released, Number(released));
      gl.uniform1f(u.u_radius, s.radius);
      gl.uniform1f(u.u_cornerN, s.cornerExponent);
      gl.uniform1f(u.u_dark, Number(theme.dark));
      if (program === glue) return;
      gl.uniform1f(u.u_bend, bend);
      gl.uniform3f(u.u_centroid, k.centroidX, k.centroidY, k.centroidZ);
      gl.uniform1f(u.u_rot, dir.spinSign * 2.4 * g);
      gl.uniform3f(u.u_flyOffset, k.vx * g, k.vy * g + 300 * (dt - g), k.vz * g);
      gl.uniform1f(u.u_opacity, opacity);
    }
    if (glueFade > 0.001) {
      bind(glue);
      gl.uniform1f(glue.uniforms.u_glueFade, glueFade);
      draw(quad);
    }
    if (opacity <= 0.001) return;
    bind(card);
    gl.uniform3f(card.uniforms.u_backColor, ...theme.surfaceRgb);
    if (!released) {
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.uniform1f(card.uniforms.u_pass, 0);
      draw(entry.cardMesh);
    }

    // MAX combines folded shadows once. If the framebuffer fails, draw directly.
    const { width: w, height: h } = this.canvas;
    this.fbo = mesh.ensureShadowFbo(gl, this.fbo, pixels(w / 2), pixels(h / 2));
    const { fbo } = this;
    if (fbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.fbo);
      gl.viewport(0, 0, fbo.width, fbo.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.blendEquation(gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
    }
    bind(shadow);
    draw(entry.shadowMesh);
    if (fbo) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      mesh.activateProgram(gl, blit.program);
      gl.bindTexture(gl.TEXTURE_2D, fbo.tex);
      draw(quad);
    }
    // Uniforms belong to the program. Only the pass and texture binding change.
    mesh.activateProgram(gl, card.program);
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.uniform1f(card.uniforms.u_pass, 1);
    draw(entry.cardMesh);
  }

  removeCard(id: string) {
    const entry = this.cards.get(id);
    if (!entry) return;
    this.cards.delete(id);
    const gl = this.gpu?.gl;
    if (gl && !gl.isContextLost()) {
      gl.deleteTexture(entry.texture);
      mesh.deleteMeshBuffers(gl, entry.cardMesh);
      mesh.deleteMeshBuffers(gl, entry.shadowMesh);
      if (!this.size) {
        mesh.releaseShadowFbo(gl, this.fbo);
        this.fbo = null;
      }
    }
    entry.snapshot.canvas.width = entry.snapshot.canvas.height = 0;
    if (!this.size) this.canvas.remove();
  }
  clear(ids: Iterable<string> = this.cards.keys()) {
    for (const id of ids) this.removeCard(id);
  }
  dispose() {
    this.clear();
    this.events.abort();
    if (this.gpu && !this.gpu.gl.isContextLost()) this.gpu.dispose();
    this.gpu = null;
    this.canvas.width = this.canvas.height = 0;
  }
}
