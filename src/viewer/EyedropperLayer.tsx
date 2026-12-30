import { Check, Copy, Search } from "kubai-icons-react/line";
import { type CSSProperties, type SyntheticEvent, useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { aloneFilter } from "../colors/colorSearch";
import type { ColorFind } from "../colors/colorFind";
import { Dab } from "../colors/Dab";
import { DropTag, Lens } from "../colors/DropTag";
import { placeBeside } from "../colors/eyedrop";
import { useColorName } from "../colors/names";
import { toRgb } from "../colors/oklab";
import { everywhere, placeOf, useColorCounts, useSettled } from "../colors/useColorCounts";
import { thumbnailUrl } from "../ipc/tagsAndSearch";
import { useBackendMirror } from "../ipc/useBackendMirror";
import { colorPreviewKey, colorPreviewMirror } from "../state/colors";
import { cardThumbnail } from "../wall/thumbnailTier";
import type { Eyedropper } from "./useEyedropper";

/** 指针停这么久才问张数。 */
const ASK = 60;
/** 色样纸上一张小图多宽。 */
const THUMB = 45;

const keep = (event: SyntheticEvent) => event.stopPropagation();

/**
 * 取色的一层：跟着指针的小牌，点一下以后是一张从色样册里抽出来的纸，上面一大笔刚取到的颜色，
 * 右边是画上原来的像素，下面是色号、同色的五张图和两个动作。两样都放在取色点旁边，不盖住它。
 */
export function EyedropperLayer({
  spot,
  stage,
  flipped,
  colors,
  copied,
  onCopy,
  onFind,
}: {
  spot: NonNullable<Eyedropper["spot"]>;
  stage: { width: number; height: number };
  flipped: boolean;
  colors: ColorFind;
  copied: boolean;
  onCopy: () => void;
  onFind: () => void;
}) {
  const { t } = useTranslation("colors");
  const nameOf = useColorName();
  const { hex, held, x, y, image, at } = spot;
  const source = everywhere(colors.source);
  const { tolerance } = colors.search;
  const settled = useSettled(hex, held ? 0 : ASK);
  const filters = useMemo(() => (settled ? [aloneFilter(settled, tolerance)] : []), [settled, tolerance]);
  const counts = useColorCounts(source, filters);
  const preview = useBackendMirror(
    colorPreviewMirror,
    colorPreviewKey(placeOf(source), toRgb(hex), tolerance, source.safe),
    held && source.ready,
  ).value;
  const count = (settled === hex ? counts?.[0] : undefined) ?? preview?.count ?? null;

  const card = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = card.current!;
    const lay = () => {
      const { width, height } = stage;
      const put = placeBeside({ x, y }, { width: el.offsetWidth, height: el.offsetHeight }, { width, height }, held);
      Object.assign(el.style, { left: `${put.left}px`, top: `${put.top}px` });
      Object.assign(line.current!.style, {
        display: put.line ? "" : "none",
        left: `${put.line?.left ?? 0}px`,
        top: `${y}px`,
        width: `${put.line?.width ?? 0}px`,
      });
    };
    lay();
    // 小图读到以后纸会变长，重新放一次。
    const observer = new ResizeObserver(lay);
    observer.observe(el);
    return () => observer.disconnect();
  }, [x, y, held, stage]);
  // 纸上滚轮不缩放底下的画。停住后换成另一个元素，要重新挂。
  // biome-ignore lint/correctness/useExhaustiveDependencies(held): 换了元素就重新挂
  useLayoutEffect(() => {
    const el = card.current!;
    const quiet = (event: WheelEvent) => event.stopPropagation();
    el.addEventListener("wheel", quiet, { passive: true });
    return () => el.removeEventListener("wheel", quiet);
  }, [held]);

  return (
    <div className="drops">
      <i className="drop-line" ref={line} />
      <i className="drop-at" style={{ left: x, top: y, "--own": hex } as CSSProperties} />
      {held ? (
        <div
          key="card"
          ref={card}
          className="drop-card"
          role="group"
          aria-label={t("dropper.card")}
          onPointerDown={keep}
          onPointerMove={keep}
          onPointerUp={keep}
          onDoubleClick={keep}
        >
          <div className="drop-paint">
            <Dab hex={hex} width={184} height={64} r={12} rough={1.5} />
            <Lens image={image} spot={at} tall flipped={flipped} />
          </div>
          <div className="drop-head" role="status">
            <b className="drop-hex">{hex.toUpperCase()}</b>
            <span className="drop-name">{nameOf(hex)}</span>
            {count !== null && (
              <span className="drop-n">{count ? t("dropper.inLibrary", { count }) : t("dropper.noneInLibrary")}</span>
            )}
          </div>
          {preview && preview.cards.length > 0 && (
            <div className="drop-thumbs">
              {preview.cards.slice(0, 5).map((one) => (
                <img
                  key={one.id}
                  src={thumbnailUrl(cardThumbnail(one, THUMB * 1.5 * window.devicePixelRatio))}
                  alt=""
                  crossOrigin="anonymous"
                  draggable={false}
                />
              ))}
            </div>
          )}
          <div className="drop-acts">
            <button type="button" className="k-btn is-quiet" data-done={copied || undefined} onClick={onCopy}>
              {copied ? (
                <Check size={14} strokeWidth={2} trigger="none" aria-hidden="true" />
              ) : (
                <Copy size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
              )}
              {copied ? t("dropper.copied") : t("dropper.copy")}
              <kbd aria-hidden="true">C</kbd>
            </button>
            <button type="button" className="k-btn is-primary" disabled={count === 0} onClick={onFind}>
              <Search size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
              {t("dropper.find")}
              <kbd aria-hidden="true">Enter</kbd>
            </button>
          </div>
        </div>
      ) : (
        <div key="live" ref={card} className="drop-live">
          <DropTag hex={hex} image={image} spot={at} flipped={flipped} count={count} />
        </div>
      )}
    </div>
  );
}
