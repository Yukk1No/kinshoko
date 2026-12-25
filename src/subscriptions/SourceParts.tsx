import { ChevronRight, ExternalLink, Heart } from "kubai-icons-react/line";
import type { ComponentPropsWithRef } from "react";
import { useTranslation } from "react-i18next";
import { Tip } from "../ui/Tip";

// 来源一行里的几样东西：图库的 pixiv 图与订阅作品的详情共用。

/** 在系统浏览器里打开。别的网站写域名，pixiv 的只有图标：前面已经写了“pixiv 作品”。`label` 换掉图标的说明。 */
export function OutsideLink({ url, name, label }: { url: string; name?: string; label?: string }) {
  const { t } = useTranslation("inspector");
  const outside = label ?? t("links.outside");
  return (
    <Tip label={name ? url : outside} align={name ? "start" : "end"}>
      <a
        className={name ? "insp-link" : "k-icon-btn is-sm"}
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={name ? undefined : outside}
        data-kubai-trigger
      >
        {name ? (
          <>
            <span>{name}</span>
            <ExternalLink size={12} aria-hidden="true" trigger="parent" strokeWidth={2} />
          </>
        ) : (
          <ExternalLink size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        )}
      </a>
    </Tip>
  );
}

type ButtonProps = Omit<ComponentPropsWithRef<"button">, "type" | "className">;

/** 在软件里去看：“pixiv 作品 ›”“画师页 ›”。 */
export function SourceLink({ tip, children, ...button }: ButtonProps & { tip: string }) {
  return (
    <Tip label={tip}>
      <button type="button" className="insp-link" {...button} data-kubai-trigger>
        {children}
        <ChevronRight size={11} aria-hidden="true" trigger="parent" strokeWidth={2} />
      </button>
    </Tip>
  );
}

/** 行尾的心形：只管 pixiv 收藏，收藏了是实心。`children` 叠在图标上（正在写时的转圈）。 */
export function BookmarkHeart({
  on,
  label,
  tip = label,
  children,
  ...button
}: ButtonProps & { on: boolean; label: string; tip?: string }) {
  return (
    <Tip label={tip}>
      <button
        type="button"
        className={on ? "k-icon-btn is-sm insp-like pw-heart-filled" : "k-icon-btn is-sm insp-like"}
        aria-label={label}
        aria-pressed={on}
        {...button}
        data-kubai-trigger
      >
        <Heart size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
        {children}
      </button>
    </Tip>
  );
}
