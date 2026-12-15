// WebGL2 5px 网格 3D Peel 着色器（GLSL ES 3.00，#181）。
// 严格执行：r = 20 圆柱弯折 + 半径 420 同切线大弧保弧长、焦距 1400 容器中心透视、
// 2px 网格残留背胶、16px 折痕 16% 压暗、无透视落影、单光源漫反射+Blinn-Phong 高光+脊线轮廓光、
// 6px 连续圆角模切边与温暖纸色背面（--surface）。

const COMMON_SDF = /* glsl */ `
float superellipseBoxSdf(vec2 p, vec2 b, float r, float n) {
  float rr = min(r, min(b.x, b.y));
  vec2 q = abs(p) - (b - vec2(rr));
  if (q.x <= 0.0 || q.y <= 0.0) {
    return max(q.x, q.y) - rr;
  }
  vec2 u = q / max(rr, 0.001);
  float lp = pow(pow(u.x, n) + pow(u.y, n), 1.0 / n);
  return (lp - 1.0) * rr;
}
`;

const COMMON_PEEL_DEFORM = /* glsl */ `
struct PeelResult {
  vec3 pos;
  float alpha;
  float u;
};

PeelResult evalPeel(
  vec2 local,
  vec2 dir,
  float sMin,
  float line,
  float bend,
  float released,
  vec3 centroidPos,
  float rot,
  vec3 flyOffset
) {
  float u = dot(local, dir) - sMin;
  float e = max(0.0, line - u);
  float along = u;
  float z = 0.0;
  float alpha = 0.0;
  if (e > 0.0) {
    float r = 20.0;
    float R = 420.0;
    float arc = r * bend;
    if (e <= arc) {
      alpha = e / r;
      along = line - r * sin(alpha);
      z = r * (1.0 - cos(alpha));
    } else {
      float rem = e - arc;
      float phi = rem / R;
      alpha = bend + phi;
      float along0 = line - r * sin(bend);
      float z0 = r * (1.0 - cos(bend));
      along = along0 + R * (sin(bend) - sin(alpha));
      z = z0 + R * (cos(bend) - cos(alpha));
    }
  }
  float delta = along - u;
  vec3 pos = vec3(local + dir * delta, z);
  if (released > 0.5) {
    vec3 rel = pos - centroidPos;
    float c = cos(rot);
    float s = sin(rot);
    vec2 rotXY = vec2(rel.x * c - rel.y * s, rel.x * s + rel.y * c);
    pos = vec3(rotXY, rel.z) + centroidPos + flyOffset;
  }
  return PeelResult(pos, alpha, u);
}
`;

/** Layer 1：残留背胶（卡片原位已揭离区域，2px 网格颗粒白色，脱离后 0.3s 消散）。 */
export const GLUE_VS = /* glsl */ `#version 300 es
precision highp float;
in vec2 a_unit;
uniform vec2 u_viewport;
uniform vec2 u_cardOrigin;
uniform vec2 u_cardSize;
uniform vec2 u_dir;
uniform float u_sMin;
out vec2 v_local;
out float v_u;

void main() {
  vec2 local = a_unit * u_cardSize;
  v_local = local;
  v_u = dot(local, u_dir) - u_sMin;
  vec2 screen = u_cardOrigin + local;
  vec2 ndc = vec2((screen.x / u_viewport.x) * 2.0 - 1.0, 1.0 - (screen.y / u_viewport.y) * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const GLUE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_local;
in float v_u;
uniform vec2 u_cardSize;
uniform float u_radius;
uniform float u_cornerN;
uniform float u_line;
uniform float u_released;
uniform float u_glueFade;
uniform float u_dark;
out vec4 fragColor;
${COMMON_SDF}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  if (u_glueFade <= 0.001) discard;
  if (u_released < 0.5 && v_u >= u_line) discard;
  vec2 halfSize = u_cardSize * 0.5;
  float d = superellipseBoxSdf(v_local - halfSize, halfSize, u_radius, u_cornerN);
  float aa = max(fwidth(d), 0.75);
  float cov = 1.0 - smoothstep(-aa * 0.5, aa * 0.5, d);
  if (cov <= 0.001) discard;
  float peelReveal = u_released > 0.5 ? 1.0 : smoothstep(0.0, 6.0, u_line - v_u);
  vec2 cell = floor(v_local / 2.0);
  float grain = mix(0.42, 1.0, hash21(cell));
  float maxOpacity = u_dark > 0.5 ? 0.12 : 0.34;
  float alpha = cov * peelReveal * grain * maxOpacity * u_glueFade;
  fragColor = vec4(vec3(1.0) * alpha, alpha);
}
`;

/** Layer 3：屏幕落影（无透视偏移 (0.14, 0.22)*z，边缘柔化 8 + 0.24*z，前 14px 渐显）。 */
export const SHADOW_VS = /* glsl */ `#version 300 es
precision highp float;
in vec2 a_local;
uniform vec2 u_viewport;
uniform vec2 u_cardOrigin;
uniform vec2 u_dir;
uniform float u_sMin;
uniform float u_line;
uniform float u_bend;
uniform float u_released;
uniform vec3 u_centroid;
uniform float u_rot;
uniform vec3 u_flyOffset;
out vec2 v_local;
out float v_u;
out float v_z;
${COMMON_PEEL_DEFORM}

void main() {
  PeelResult res = evalPeel(a_local, u_dir, u_sMin, u_line, u_bend, u_released, u_centroid, u_rot, u_flyOffset);
  v_local = a_local;
  v_u = res.u;
  v_z = max(0.0, res.pos.z);
  vec2 worldXY = u_cardOrigin + res.pos.xy;
  vec2 screen = worldXY + vec2(0.14, 0.22) * v_z;
  vec2 ndc = vec2((screen.x / u_viewport.x) * 2.0 - 1.0, 1.0 - (screen.y / u_viewport.y) * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const SHADOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_local;
in float v_u;
in float v_z;
uniform vec2 u_cardSize;
uniform float u_radius;
uniform float u_cornerN;
uniform float u_line;
uniform float u_released;
uniform float u_opacity;
uniform float u_dark;
out vec4 fragColor;
${COMMON_SDF}

void main() {
  if (u_opacity <= 0.001) discard;
  if (u_released < 0.5 && v_u >= u_line) discard;
  float lift = clamp(v_z / 14.0, 0.0, 1.0);
  if (lift <= 0.001) discard;
  vec2 halfSize = u_cardSize * 0.5;
  float dOuter = superellipseBoxSdf(v_local - halfSize, halfSize + vec2(6.0), u_radius + 6.0, u_cornerN);
  float blur = 8.0 + 0.24 * v_z;
  float soft = 1.0 - smoothstep(-blur * 0.35, blur * 0.65, dOuter);
  if (soft <= 0.001) discard;
  float base = u_dark > 0.5 ? 0.50 : 0.34;
  float alpha = soft * lift * (base / (1.0 + v_z / 170.0)) * u_opacity;
  fragColor = vec4(0.0, 0.0, 0.0, alpha);
}
`;

/** 将去重后的阴影 FBO 纹理一次性合入主画布。 */
export const SHADOW_BLIT_VS = /* glsl */ `#version 300 es
precision highp float;
in vec2 a_unit;
out vec2 v_uv;
void main() {
  v_uv = a_unit;
  gl_Position = vec4(a_unit * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const SHADOW_BLIT_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_shadowTex;
out vec4 fragColor;
void main() {
  float a = texture(u_shadowTex, v_uv).a;
  if (a <= 0.001) discard;
  fragColor = vec4(0.0, 0.0, 0.0, a);
}
`;

/** Layer 2（仍贴着的部分，u_pass=0）与 Layer 4（翻起面，u_pass=1）。 */
export const CARD_VS = /* glsl */ `#version 300 es
precision highp float;
in vec2 a_local;
uniform vec2 u_viewport;
uniform vec2 u_cardOrigin;
uniform vec2 u_cardSize;
uniform vec2 u_dir;
uniform float u_sMin;
uniform float u_line;
uniform float u_bend;
uniform float u_released;
uniform float u_pass;
uniform vec3 u_centroid;
uniform float u_rot;
uniform vec3 u_flyOffset;
out vec2 v_local;
out vec2 v_uv;
out float v_u;
out float v_alpha;
${COMMON_PEEL_DEFORM}

void main() {
  v_local = a_local;
  v_uv = a_local / u_cardSize;
  if (u_pass < 0.5) {
    v_u = dot(a_local, u_dir) - u_sMin;
    v_alpha = 0.0;
    vec2 screen = u_cardOrigin + a_local;
    vec2 ndc = vec2((screen.x / u_viewport.x) * 2.0 - 1.0, 1.0 - (screen.y / u_viewport.y) * 2.0);
    gl_Position = vec4(ndc, 0.0, 1.0);
    return;
  }
  PeelResult res = evalPeel(a_local, u_dir, u_sMin, u_line, u_bend, u_released, u_centroid, u_rot, u_flyOffset);
  v_u = res.u;
  v_alpha = res.alpha;
  vec2 worldXY = u_cardOrigin + res.pos.xy;
  vec2 center = u_viewport * 0.5;
  float persp = 1400.0 / max(120.0, 1400.0 - res.pos.z);
  vec2 screen = center + (worldXY - center) * persp;
  vec2 ndc = vec2((screen.x / u_viewport.x) * 2.0 - 1.0, 1.0 - (screen.y / u_viewport.y) * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const CARD_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_local;
in vec2 v_uv;
in float v_u;
in float v_alpha;
uniform sampler2D u_tex;
uniform vec2 u_cardSize;
uniform vec2 u_dir;
uniform float u_radius;
uniform float u_cornerN;
uniform float u_line;
uniform float u_released;
uniform float u_pass;
uniform float u_rot;
uniform float u_opacity;
uniform float u_dark;
uniform vec3 u_backColor;
out vec4 fragColor;
${COMMON_SDF}

void main() {
  vec2 halfSize = u_cardSize * 0.5;
  vec2 p = v_local - halfSize;
  float dInner = superellipseBoxSdf(p, halfSize, u_radius, u_cornerN);

  // Pass 0: attached portion aligned pixel-exact to card; darken 16% within 16px of crease.
  if (u_pass < 0.5) {
    if (v_u < u_line) discard;
    float aa = max(fwidth(dInner), 0.75);
    float cov = 1.0 - smoothstep(-aa * 0.5, aa * 0.5, dInner);
    if (cov <= 0.001) discard;
    vec4 tex = texture(u_tex, clamp(v_uv, 0.0, 1.0));
    vec3 rgb = tex.a > 0.001 ? tex.rgb / tex.a : vec3(0.0);
    float crease = 1.0 - 0.16 * (1.0 - clamp((v_u - u_line) / 16.0, 0.0, 1.0));
    rgb *= crease;
    float a = cov * tex.a;
    fragColor = vec4(rgb * a, a);
    return;
  }

  // Pass 1: peeled portion drawn from fixed end to free end without a depth buffer.
  if (u_opacity <= 0.001) discard;
  if (u_released < 0.5 && v_u > u_line) discard;
  float dOuter = superellipseBoxSdf(p, halfSize + vec2(6.0), u_radius + 6.0, u_cornerN);
  float aaOut = max(fwidth(dOuter), 0.75);
  float outerCov = 1.0 - smoothstep(-aaOut * 0.5, aaOut * 0.5, dOuter);
  if (outerCov <= 0.001) discard;

  float aaIn = max(fwidth(dInner), 0.75);
  float innerCov = 1.0 - smoothstep(-aaIn * 0.5, aaIn * 0.5, dInner);

  // Smoothly reveal the 6px die-cut border over the first few pixels past the crease.
  float dieCutReveal = u_released > 0.5 ? 1.0 : smoothstep(0.0, 5.0, u_line - v_u);
  float shapeCov = mix(innerCov, outerCov, dieCutReveal);
  if (shapeCov <= 0.001) discard;

  vec2 dirRot = u_dir;
  if (u_released > 0.5) {
    float c = cos(u_rot);
    float s = sin(u_rot);
    dirRot = vec2(u_dir.x * c - u_dir.y * s, u_dir.x * s + u_dir.y * c);
  }
  vec3 n = normalize(vec3(dirRot * sin(v_alpha), cos(v_alpha)));
  bool isBack = !gl_FrontFacing;
  if (isBack) n = -n;

  vec3 L = normalize(vec3(-0.35, -0.55, 0.76));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float diff = 0.74 + 0.26 * max(dot(n, L), 0.0) / L.z;
  float specFade = clamp(v_alpha / 0.5, 0.0, 1.0);
  float spec = pow(max(dot(n, H), 0.0), 24.0) * 0.14 * specFade;
  float rim = pow(1.0 - abs(n.z), 5.0) * 0.50;

  vec3 dieCutWhite = u_dark > 0.5 ? vec3(0.94, 0.93, 0.91) : vec3(1.0, 0.996, 0.99);
  vec3 rgb;
  if (isBack) {
    // Sticker back face: warm paper --surface with gentle lift (never --accent).
    vec3 backPaper = u_dark > 0.5
      ? mix(u_backColor, vec3(0.95, 0.92, 0.86), 0.14)
      : mix(u_backColor, vec3(1.0, 0.992, 0.975), 0.28);
    // Subtle lighter outer 6px rim along the back die-cut margin.
    vec3 backBase = mix(mix(backPaper, dieCutWhite, u_dark > 0.5 ? 0.18 : 0.45), backPaper, innerCov);
    rgb = backBase * diff + vec3(spec * 0.72 + rim * 0.85);
  } else {
    vec4 tex = texture(u_tex, clamp(v_uv, 0.0, 1.0));
    vec3 texRgb = tex.a > 0.001 ? tex.rgb / tex.a : vec3(0.0);
    vec3 base = mix(dieCutWhite, texRgb, innerCov);
    rgb = base * diff + vec3(spec + rim);
  }

  float outAlpha = shapeCov * u_opacity;
  fragColor = vec4(clamp(rgb, 0.0, 1.0) * outAlpha, outAlpha);
}
`;
