import { useLayoutEffect, useState } from "react";

/** 新请求、输入变化和卸载都使旧请求的成功与失败失效。 */
export function useLatestRequest() {
  const [requests] = useState(() => {
    let generation = 0;
    const invalidate = () => {
      generation++;
    };
    const begin = () => {
      const mine = ++generation;
      return () => mine === generation;
    };
    return { begin, invalidate };
  });
  useLayoutEffect(() => requests.invalidate, [requests]);
  return requests;
}
