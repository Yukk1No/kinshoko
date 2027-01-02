// 通知停在哪由正在看的那一页量好，写在根元素上；notice.css 按它定位。这几个变量只在这里写、清（notice.guard.test.ts）。

/** 离窗口右边、离窗口底边、最多多宽。 */
const NOTICE_VARS = ["--k-notice-right", "--k-notice-bottom", "--k-notice-max"] as const;

/** 通知定位现在归哪一页（根元素的 `data-notice-host`）：只有它写、清通知的根变量，退场页的晚回调不抢。 */
export const noticeOwner = () => document.documentElement.dataset.noticeHost;

/** 接管通知定位。 */
export function claimNotice(owner: string) {
  document.documentElement.dataset.noticeHost = owner;
}

/** 交还通知定位：只有现在的主人（或没有主人时）才去掉根变量，通知回到窗口右下角。 */
export function releaseNotice(owner: string) {
  const root = document.documentElement;
  const now = noticeOwner();
  if (now !== undefined && now !== owner) return;
  if (now === owner) delete root.dataset.noticeHost;
  for (const name of NOTICE_VARS) root.style.removeProperty(name);
}

/**
 * 写通知的根变量；别的页拥有定位时不写。根元素上的自定义属性一变，整页都要重算样式，
 * 所以和根上现在的值一样时不写（比的是根上的值，不是上次写的：交还或别的页会改掉它们）。
 */
export function writeNotice(owner: string, anchor: { right: number; bottom: number; maxWidth: number }) {
  const now = noticeOwner();
  if (now !== undefined && now !== owner) return;
  const root = document.documentElement.style;
  // 多出的空地不改变通知宽度，侧栏开合时也就不用为它重算整页样式。
  const limit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--notice-max-w"));
  const maxWidth = Math.min(anchor.maxWidth, limit || anchor.maxWidth);
  const values = [`${anchor.right}px`, `${anchor.bottom}px`, `${maxWidth}px`];
  NOTICE_VARS.forEach((name, i) => {
    if (root.getPropertyValue(name) !== values[i]) root.setProperty(name, values[i]);
  });
}
