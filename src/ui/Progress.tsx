/**
 * 一条进度（`.k-progress`）：通知、对话框与设置里的进度条都是它。宽度跟着所在的地方，外边距由那里给。
 * `value` 为空时还不知道走了多少，画成不定长。
 */
export function Progress({ label, value, max }: { label: string; value: number | undefined; max: number }) {
  // 扫描阶段总数还是 0，进度条停在 0；数到的比总数多时也不超过头。
  const end = Math.max(max, 1);
  return (
    <progress
      className="k-progress"
      aria-label={label}
      max={end}
      value={value === undefined ? undefined : Math.min(value, end)}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value === undefined ? undefined : Math.min(value, max)}
    />
  );
}
