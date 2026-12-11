// 打包成一个 HTML 后没有开发服务器回色块：/__thumb/ 开头的图片地址在这里就地换成同样的 SVG 色块。
function swatch(url: string): string | null {
  const match = /\/__thumb\/[^/]+\/p(\d+)-(\d+)x(\d+)\//.exec(url);
  if (!match) return null;
  const [n, w, h] = match.slice(1).map(Number);
  const hue = (n * 47) % 360;
  const light = 38 + ((n * 29) % 40);
  const chroma = n % 5 === 0 ? 0 : 0.03 + ((n * 13) % 9) / 100;
  const from = `oklch(${light}% ${chroma} ${hue})`;
  const to = `oklch(${Math.max(18, light - 22)}% ${chroma * 0.8} ${(hue + 28) % 360})`;
  const spot = `oklch(${Math.min(94, light + 24)}% ${chroma * 0.6} ${(hue + 340) % 360})`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient><radialGradient id="s" cx="${0.25 + (n % 4) * 0.17}" cy="${0.22 + (n % 3) * 0.2}" r="0.55"><stop offset="0" stop-color="${spot}" stop-opacity="0.85"/><stop offset="1" stop-color="${spot}" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/><rect width="${w}" height="${h}" fill="url(#s)"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function installThumbs() {
  const proto = HTMLImageElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "src")!;
  Object.defineProperty(proto, "src", {
    ...desc,
    set(this: HTMLImageElement, value: string) {
      desc.set!.call(this, swatch(String(value)) ?? value);
    },
  });
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name: string, value: string) {
    if (this instanceof HTMLImageElement && name === "src") value = swatch(String(value)) ?? value;
    return setAttribute.call(this, name, value);
  };
}
