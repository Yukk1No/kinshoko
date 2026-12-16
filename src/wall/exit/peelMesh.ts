// WebGL2 着色器编译、5px 有序网格构建与离屏去重阴影 FBO 工具（#181）。
import type { PeelDirection } from "./geometry";
import { MESH_CELL_PX } from "./types";

export type CompiledProgram = {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
};

export type MeshBuffers = {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
  indexCount: number;
  indexType: number;
};

/** 封装 `gl.useProgram`，避免静态检查将 WebGL API 误判为 React Hook。 */
export function activateProgram(gl: WebGL2RenderingContext, program: WebGLProgram): void {
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL2RenderingContext.useProgram 不是 React Hook
  gl.useProgram(program);
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function linkProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string,
  uniformNames: readonly string[],
): CompiledProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniformNames) {
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

/**
 * 构建 5px 网格顶点与索引：所有格子按中心在 `dir` 上的投影降序排列（由固定端向自由端），
 * 使翻起面无需 depth buffer 即可严格按由远及近顺序正确遮挡并保持透明抗锯齿边缘。
 */
export function buildOrderedMesh(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
  pad: number,
  dir: PeelDirection,
  attrLocation: number,
): MeshBuffers | null {
  const minX = -pad;
  const maxX = width + pad;
  const minY = -pad;
  const maxY = height + pad;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const cols = Math.max(2, Math.ceil(spanX / MESH_CELL_PX));
  const rows = Math.max(2, Math.ceil(spanY / MESH_CELL_PX));

  const vxCount = (cols + 1) * (rows + 1);
  const vertices = new Float32Array(vxCount * 2);
  let ptr = 0;
  for (let iy = 0; iy <= rows; iy++) {
    const y = minY + (spanY * iy) / rows;
    for (let ix = 0; ix <= cols; ix++) {
      const x = minX + (spanX * ix) / cols;
      vertices[ptr++] = x;
      vertices[ptr++] = y;
    }
  }

  type Cell = { ix: number; iy: number; u: number };
  const cells: Cell[] = new Array(cols * rows);
  let ci = 0;
  for (let iy = 0; iy < rows; iy++) {
    const cy = minY + (spanY * (iy + 0.5)) / rows;
    for (let ix = 0; ix < cols; ix++) {
      const cx = minX + (spanX * (ix + 0.5)) / cols;
      cells[ci++] = { ix, iy, u: cx * dir.dx + cy * dir.dy };
    }
  }
  // 降序：固定端（u 大）先画，自由端（u 小，翻起后盖在上方）后画。
  cells.sort((a, b) => b.u - a.u);

  const stride = cols + 1;
  const useUint32 = vxCount > 65535;
  const indices = useUint32 ? new Uint32Array(cells.length * 6) : new Uint16Array(cells.length * 6);
  let idx = 0;
  for (const cell of cells) {
    const tl = cell.iy * stride + cell.ix;
    const tr = tl + 1;
    const bl = tl + stride;
    const br = bl + 1;
    indices[idx++] = tl;
    indices[idx++] = bl;
    indices[idx++] = br;
    indices[idx++] = tl;
    indices[idx++] = br;
    indices[idx++] = tr;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  if (!vao || !vbo || !ibo) {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    if (ibo) gl.deleteBuffer(ibo);
    return null;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(attrLocation);
  gl.vertexAttribPointer(attrLocation, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);

  return {
    vao,
    vbo,
    ibo,
    indexCount: indices.length,
    indexType: useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
  };
}

export function buildUnitQuad(gl: WebGL2RenderingContext, attrLocation: number): MeshBuffers | null {
  const vertices = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const indices = new Uint16Array([0, 2, 3, 0, 3, 1]);
  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  if (!vao || !vbo || !ibo) {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    if (ibo) gl.deleteBuffer(ibo);
    return null;
  }
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(attrLocation);
  gl.vertexAttribPointer(attrLocation, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, vbo, ibo, indexCount: 6, indexType: gl.UNSIGNED_SHORT };
}

export function deleteMeshBuffers(gl: WebGL2RenderingContext, mesh: MeshBuffers): void {
  gl.deleteVertexArray(mesh.vao);
  gl.deleteBuffer(mesh.vbo);
  gl.deleteBuffer(mesh.ibo);
}

/** 复用离屏阴影帧缓冲（`gl.MAX` 去重，避免卷边折回时落影双倍叠加）。 */
export type ShadowFbo = {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
};

export function ensureShadowFbo(
  gl: WebGL2RenderingContext,
  current: ShadowFbo | null,
  width: number,
  height: number,
): ShadowFbo | null {
  if (current && current.width === width && current.height === height) return current;
  if (current) releaseShadowFbo(gl, current);
  const fbo = gl.createFramebuffer();
  const tex = gl.createTexture();
  if (!fbo || !tex) {
    if (fbo) gl.deleteFramebuffer(fbo);
    if (tex) gl.deleteTexture(tex);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!ok) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    return null;
  }
  return { fbo, tex, width, height };
}

export function releaseShadowFbo(gl: WebGL2RenderingContext, fbo: ShadowFbo | null): void {
  if (!fbo) return;
  gl.deleteFramebuffer(fbo.fbo);
  gl.deleteTexture(fbo.tex);
}
