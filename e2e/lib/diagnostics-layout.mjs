export function diagnosticsLayout() {
  const row = document.querySelector(".runtime-details .k-set-row-main");
  const title = row.querySelector(".k-list-title");
  const version = row.querySelector(".k-list-meta");
  const pill = row.querySelector(".k-pill");
  const originalWidth = row.style.inlineSize;
  const measure = (width) => {
    row.style.inlineSize = `${width}px`;
    const { left, right } = row.getBoundingClientRect();
    const { top: titleTop, bottom: titleBottom } = title.getBoundingClientRect();
    const { top: pillTop, bottom: pillBottom, left: pillLeft, right: pillRight } = pill.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(version);
    const lines = [...range.getClientRects()];
    const versionTop = lines[0].top;
    const versionBottom = lines.at(-1).bottom;
    return {
      width,
      lines: lines.length,
      beside: lines.every((line) => line.right <= pillLeft) && pillTop < versionBottom && pillBottom > versionTop,
      below: pillTop >= versionBottom,
      inside: lines.every((line) => line.left >= left && line.right <= right) && pillRight <= right,
      separateFromTitle: versionTop >= titleBottom && pillTop >= titleTop,
    };
  };
  try {
    return [measure(252), measure(200), measure(124)];
  } finally {
    row.style.inlineSize = originalWidth;
  }
}

export const diagnosticsLayoutCases = [
  { width: 252, lines: 1, beside: true, below: false, inside: true, separateFromTitle: true },
  { width: 200, lines: 2, beside: true, below: false, inside: true, separateFromTitle: true },
  { width: 124, lines: 2, beside: false, below: true, inside: true, separateFromTitle: true },
];
