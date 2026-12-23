import { useEffect, type ComponentProps } from "react";
import { Wall, type BrowserCard } from "./Wall";
import { useWallResults } from "./wallResults";

/** 像工作区那样持有浏览结果的图片墙：测试由此读到工作区看见的卡片与张数。 */
export function ObservedWall({
  onCardsChange,
  onTotalChange,
  view = "",
  ...props
}: Omit<ComponentProps<typeof Wall>, "results"> & {
  onCardsChange?: (cards: BrowserCard[]) => void;
  onTotalChange?: (count: number | null) => void;
  /** 视图键：变了图片墙重新挂载。 */
  view?: string;
}) {
  const results = useWallResults(view);
  const { shown, count } = results;
  useEffect(() => onCardsChange?.(shown), [shown, onCardsChange]);
  useEffect(() => onTotalChange?.(count), [count, onTotalChange]);
  return <Wall key={view} {...props} results={results} />;
}
