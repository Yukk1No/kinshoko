// 原型的方案与慢放：存在 <html data-proto> 与查询参数里，切换条改它，钩子每次换页时读一次。
export type Variant = "now" | "a" | "b" | "c";
export const VARIANTS: { id: Variant; name: string }[] = [
  { id: "now", name: "现在" },
  { id: "a", name: "甲 纸展开" },
  { id: "b", name: "乙 上下翻" },
  { id: "c", name: "丙 从图标长出" },
];
const params = new URLSearchParams(location.search);
const root = document.documentElement;
export const pose = {
  variant: (VARIANTS.some((v) => v.id === params.get("v")) ? params.get("v") : "a") as Variant,
  slow: params.get("slow") === "1",
  theme: (params.get("theme") as "light" | "dark" | null) ?? null,
};
const TOKENS: Record<string, number> = { "--t-fast": 120, "--t": 200, "--t-slow": 260, "--t-pop": 220, "--t-icon": 420 };
export function applyPose() {
  root.dataset.proto = pose.variant;
  if (pose.theme) root.dataset.theme = pose.theme;
  else delete root.dataset.theme;
  for (const [name, ms] of Object.entries(TOKENS)) {
    if (pose.slow) root.style.setProperty(name, `${ms * 8}ms`);
    else root.style.removeProperty(name);
  }
  const next = new URLSearchParams();
  next.set("v", pose.variant);
  if (pose.slow) next.set("slow", "1");
  if (pose.theme) next.set("theme", pose.theme);
  history.replaceState(null, "", `?${next}`);
}
