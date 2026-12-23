/** 一层目录连着它后面的分隔符；开头的 `\\` 归第一段。 */
const SEGMENT = /[\\/]*[^\\/]+[\\/]*/g;

/** 完整路径，优先在目录之间换行：一层目录的名字不拆开，比整行还宽时才在名字里折（样式 `.k-path`，ui.css）。 */
export function PathText({ path }: { path: string }) {
  return (
    <span className="k-path">
      {(path.match(SEGMENT) ?? [path]).map((part, index) => (
        <span key={index}>{part}</span>
      ))}
    </span>
  );
}
