import { Tags } from "kubai-icons-react/line";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { InspectorFit } from "../library/InspectorFit";

const UNFIT = Symbol();

/**
 * 同类对象详情的共用正文外壳：图库单图、图集、多选、全选与订阅页作品共用。
 * 默认继承标本卡整体节奏（宽松 24 px、空间不足先收紧到 16 px、撑满纸底）。
 * 传入 `fit` 时自动按内容变化重算高度；单图与多选由 `TagPanel` 内的 `useTagFold` 一并计算标签折档，不重复包裹。
 */
export function InspectorDetails({
  label,
  fit = UNFIT,
  children,
}: {
  label?: string;
  fit?: unknown;
  children?: ReactNode;
}) {
  return (
    <div className="selection is-specimen" aria-label={label}>
      {fit !== UNFIT ? <InspectorFit content={fit}>{children}</InspectorFit> : children}
    </div>
  );
}

/** 最上面的名字一栏：单图是作者或文件名，图集是共同的作者，选中几张时是张数，订阅作品是画师与作品名。`actions` 排在行尾。 */
export function InspectorName({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <header className="insp-name">
      <div>{children}</div>
      {actions}
    </header>
  );
}

/** 标签区。标题只给读屏：标签自己看得出是什么。 */
export function InspectorTags({ busy = false, children }: { busy?: boolean; children: ReactNode }) {
  const { t } = useTranslation("tags");
  return (
    <section className="tag-panel insp-sec k-tags" aria-label={t("panel.label")} aria-busy={busy}>
      <h4 className="sr-only">
        <Tags size={13} aria-hidden="true" trigger="none" strokeWidth={2} />
        {t("panel.title")}
      </h4>
      {children}
    </section>
  );
}

/**
 * 浅暖沙事实托盘：图库单图与订阅作品（来源、位置、分级）、图库多选（文件夹、分级）与订阅多选（位置、分级）共用。
 * 与一行内容直接相关的动作是行尾的 24 px 图标（`.insp-source-acts`），例如来源行尾的 pixiv 收藏与浏览器。
 */
export function InspectorTray({ children }: { children: ReactNode }) {
  return <dl className="insp-facts is-tray">{children}</dl>;
}
