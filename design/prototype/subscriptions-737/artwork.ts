// 确定性 SVG 样张生成引擎：离线与单文件 HTML 均可零外链渲染出富有构图层次的插画、漫画、动图与头像。

const cache = new Map<string, string>();

export function workPageId(workId: string, pageIndex: number): string {
  return `${workId}:p${pageIndex}`;
}

export function parseWorkPageId(id: string): { workId: string; pageIndex: number } | null {
  const match = /^(.+):p(\d+)$/.exec(id);
  if (!match) return null;
  return { workId: match[1], pageIndex: Number(match[2]) };
}

type ArtworkSpec = {
  key: string;
  seed: number;
  pageIndex: number;
  isManga?: boolean;
  isAnimation?: boolean;
  isExplicit?: boolean;
  w?: number;
  h?: number;
};

const metadataRegistry = new Map<string, { seed: number; isManga: boolean; isAnimation: boolean; isExplicit: boolean }>();

export function registerWorkArtworkMeta(
  workId: string,
  meta: { seed: number; isManga: boolean; isAnimation: boolean; isExplicit: boolean },
): void {
  metadataRegistry.set(workId, meta);
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildIllustrationSvg(spec: ArtworkSpec): string {
  const w = spec.w ?? 360;
  const h = spec.h ?? 480;
  const hue = (spec.seed * 47 + spec.pageIndex * 23) % 360;
  const hue2 = (hue + 38 + spec.pageIndex * 11) % 360;
  const hue3 = (hue + 195) % 360;
  const lightTop = spec.isManga ? 90 : 48 + ((spec.seed + spec.pageIndex) % 24);
  const lightBot = spec.isManga ? 74 : Math.max(18, lightTop - 26);
  const chroma = spec.isManga ? 0.015 : 0.08 + ((spec.seed % 5) * 0.014);

  const cTop = `oklch(${lightTop}% ${chroma} ${hue})`;
  const cBot = `oklch(${lightBot}% ${chroma * 0.9} ${hue2})`;
  const cAccent = `oklch(${Math.min(92, lightTop + 22)}% ${spec.isManga ? 0.03 : chroma * 1.4} ${hue3})`;
  const cInk = spec.isManga ? "oklch(28% 0.02 270)" : `oklch(22% ${chroma * 0.5} ${hue})`;

  const cx = Math.round(w * (0.28 + ((spec.seed + spec.pageIndex * 7) % 44) / 100));
  const cy = Math.round(h * (0.24 + ((spec.seed + spec.pageIndex * 5) % 32) / 100));
  const r = Math.round(Math.min(w, h) * (0.16 + ((spec.seed % 4) * 0.035)));

  const horizonY = Math.round(h * (0.58 + (spec.pageIndex % 3) * 0.06));
  const peakX = Math.round(w * (0.35 + ((spec.seed * 3 + spec.pageIndex * 13) % 35) / 100));
  const peakY = Math.round(horizonY - h * 0.19);

  // 漫画用简洁几何分格线条；插画用柔和几何构图层；动图附加柔和矢量环标。
  const layer = spec.isManga
    ? `<rect x="18" y="18" width="${w - 36}" height="${Math.round(h * 0.42)}" rx="4" fill="none" stroke="${cInk}" stroke-opacity="0.28" stroke-width="2"/>
       <rect x="18" y="${Math.round(h * 0.46)}" width="${Math.round((w - 44) * 0.48)}" height="${Math.round(h * 0.44)}" rx="4" fill="${cInk}" fill-opacity="0.08" stroke="${cInk}" stroke-opacity="0.28" stroke-width="2"/>
       <rect x="${Math.round(18 + (w - 44) * 0.48 + 8)}" y="${Math.round(h * 0.46)}" width="${Math.round((w - 44) * 0.52)}" height="${Math.round(h * 0.44)}" rx="4" fill="none" stroke="${cInk}" stroke-opacity="0.28" stroke-width="2"/>
       <circle cx="${cx}" cy="${Math.round(h * 0.25)}" r="${Math.round(r * 0.65)}" fill="${cAccent}" fill-opacity="0.72"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${cAccent}" fill-opacity="0.78"/>
       <circle cx="${cx}" cy="${cy}" r="${Math.round(r * 1.48)}" fill="none" stroke="${cAccent}" stroke-opacity="0.24" stroke-width="1.5"/>
       <path d="M0 ${horizonY} L${peakX} ${peakY} L${w} ${horizonY + 18} V${h} H0 Z" fill="${cInk}" fill-opacity="0.26"/>
       <path d="M0 ${horizonY + 26} Q${Math.round(w * 0.48)} ${horizonY - 12} ${w} ${horizonY + 10} V${h} H0 Z" fill="${cInk}" fill-opacity="0.34"/>`;

  const ugoiraMark = spec.isAnimation
    ? `<circle cx="${Math.round(w / 2)}" cy="${Math.round(h / 2)}" r="${Math.round(Math.min(w, h) * 0.14)}" fill="rgba(0,0,0,0.42)" stroke="rgba(255,255,255,0.85)" stroke-width="2"/>
       <polygon points="${Math.round(w / 2 - 8)},${Math.round(h / 2 - 12)} ${Math.round(w / 2 - 8)},${Math.round(h / 2 + 12)} ${Math.round(w / 2 + 14)},${Math.round(h / 2)}" fill="#ffffff"/>`
    : "";

  const explicitBand = spec.isExplicit
    ? `<rect x="0" y="0" width="${w}" height="6" fill="oklch(68% 0.16 12)" fill-opacity="0.65"/>`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0.85" y2="1">
    <stop offset="0%" stop-color="${cTop}"/>
    <stop offset="100%" stop-color="${cBot}"/>
  </linearGradient>
</defs>
<rect width="${w}" height="${h}" fill="url(#bg)"/>
${layer}
${ugoiraMark}
${explicitBand}
</svg>`;
}

function svgToDataUri(svg: string, fragment?: string): string {
  const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return fragment ? `${encoded}#${fragment}` : encoded;
}

function getSpecForImageId(imageId: string): ArtworkSpec {
  const parsed = parseWorkPageId(imageId);
  const workId = parsed?.workId ?? imageId;
  const pageIndex = parsed?.pageIndex ?? 0;
  const meta = metadataRegistry.get(workId);
  const seed = meta?.seed ?? hashString(workId) % 97;
  return {
    key: `${workId}:${pageIndex}`,
    seed,
    pageIndex,
    isManga: meta?.isManga ?? false,
    isAnimation: meta?.isAnimation ?? false,
    isExplicit: meta?.isExplicit ?? false,
  };
}

export function protoThumbUrl(address: string): string {
  // address 形如 "<libraryId>/<imageId>/<tier>" 或直接使用 imageId
  const parts = address.split("/");
  const imageId = parts.length >= 2 ? parts[1]! : address;
  const cacheKey = `thumb:${imageId}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const uri = svgToDataUri(buildIllustrationSvg(getSpecForImageId(imageId)));
  cache.set(cacheKey, uri);
  return uri;
}

export function protoDisplayUrl(libraryId: string, imageId: string): string {
  const cacheKey = `full:${libraryId}:${imageId}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const spec = getSpecForImageId(imageId);
  const uri = svgToDataUri(buildIllustrationSvg({ ...spec, w: 960, h: 1280 }), "full");
  cache.set(cacheKey, uri);
  return uri;
}

export function protoDisplayScaledUrl(libraryId: string, imageId: string, targetPx: number): string {
  const cacheKey = `fit:${libraryId}:${imageId}:${targetPx}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const spec = getSpecForImageId(imageId);
  const uri = svgToDataUri(buildIllustrationSvg({ ...spec, w: 720, h: 960 }), `fit-${targetPx}`);
  cache.set(cacheKey, uri);
  return uri;
}

export function protoPximgUrl(url: string): string | null {
  if (!url.startsWith("https://i.pximg.net/")) return null;
  const hit = cache.get(`pximg:${url}`);
  if (hit) return hit;
  const avatarMatch = /avatar\/([^/?#]+)/.exec(url);
  if (avatarMatch) {
    const id = avatarMatch[1]!;
    const seed = hashString(id);
    const hue = seed % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
<defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="oklch(68% 0.12 ${hue})"/><stop offset="100%" stop-color="oklch(44% 0.14 ${(hue + 45) % 360})"/></linearGradient></defs>
<rect width="80" height="80" fill="url(#a)"/>
<circle cx="40" cy="31" r="14" fill="rgba(255,255,255,0.88)"/>
<path d="M16 74 C16 54 64 54 64 74 Z" fill="rgba(255,255,255,0.82)"/>
</svg>`;
    const uri = svgToDataUri(svg);
    cache.set(`pximg:${url}`, uri);
    return uri;
  }
  const workMatch = /work\/([^/]+)\/(\d+)/.exec(url);
  const workId = workMatch?.[1] ?? url;
  const pageIndex = Number(workMatch?.[2] ?? 0);
  const uri = protoThumbUrl(workPageId(workId, pageIndex));
  cache.set(`pximg:${url}`, uri);
  return uri;
}
