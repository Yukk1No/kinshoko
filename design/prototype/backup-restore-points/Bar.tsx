import type { Case } from "./backup";

export type Pose = { case: Case; before: boolean };

/** 情况记在网址的 # 后面（例如 #never-before）：发布出去的页面只保留 #。 */
export function readCase(): Pose {
  const [c, before] = location.hash.slice(1).split("-");
  return { case: c === "never" || c === "fine" ? c : "unplugged", before: before === "before" };
}

const cases: [Case, string][] = [
  ["unplugged", "「私人收藏」的移动盘 3 天没插"],
  ["never", "「新图库」的硬盘没插，从没备份上"],
  ["fine", "都备份上了"],
];

const go = (pose: Pose) => () => {
  location.hash = `${pose.case}${pose.before ? "-before" : ""}`;
  location.reload();
};

export function Bar({ pose }: { pose: Pose }) {
  return (
    <nav className="proto-bar" aria-label="原型切换">
      <span className="proto-bar-label">情况</span>
      {cases.map(([c, label]) => (
        <button key={c} type="button" onClick={go({ ...pose, case: c })} aria-current={pose.case === c || undefined}>
          {label}
        </button>
      ))}
      <span className="proto-bar-gap" />
      <button type="button" onClick={go({ ...pose, before: true })} aria-current={pose.before || undefined}>现在</button>
      <button type="button" onClick={go({ ...pose, before: false })} aria-current={!pose.before || undefined}>改后</button>
    </nav>
  );
}
