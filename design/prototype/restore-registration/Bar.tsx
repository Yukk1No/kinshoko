export type Scene = "file" | "card" | "sidebar" | "empty" | "fine";
const scenes: [Scene, string][] = [
  ["file", "从备份文件恢复"],
  ["card", "导入时认出备份"],
  ["sidebar", "重启后仍没加入"],
  ["empty", "新电脑，还没有图库"],
  ["fine", "全部顺利"],
];
export const readScene = (): Scene => scenes.find(([s]) => s === location.hash.slice(1))?.[0] ?? "file";

export function Bar({ scene }: { scene: Scene }) {
  return (
    <nav className="proto-bar" aria-label="原型切换">
      <span className="proto-bar-label">情况</span>
      {scenes.map(([s, label]) => (
        <button key={s} type="button" aria-current={scene === s || undefined} onClick={() => { location.hash = s; location.reload(); }}>{label}</button>
      ))}
      <span className="proto-bar-gap" />
      <span className="proto-bar-label">第一次“加入列表”仍失败，第二次成功</span>
    </nav>
  );
}
