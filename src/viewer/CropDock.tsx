import type { Region } from "../bindings/Region";
import { type CssRect } from "./crop";
import { Pin, RotateCcw, XSmall } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Dock } from "../ui/Dock";
import { Tip } from "../ui/Tip";
import { FollowDock } from "../ui/FollowDock";
import { OriginalStar } from "../ui/OriginalStar";

// 框选工具始终留在舞台内。读数只在三个动作和两侧留白之外有空间时展示。

type Props = {
  shownCropRect: CssRect;
  crop: Region;
  viewport: { width: number; height: number; left: number; top: number; dpr: number };
  cropTool: (id: string) => void;
  pinning: boolean;
};

export function CropDock({ shownCropRect, crop, viewport, cropTool, pinning }: Props) {
  const { t } = useTranslation(["viewer", "common"]);
  const dimensions = `${crop.width} × ${crop.height}`;
  // 140px dock + 16px margins + readout padding, divider and star. Budget tabular digits generously.
  const showSize = viewport.width >= 188 + dimensions.length * 9;
  return (
    <FollowDock className="viewer-crop-tools" anchor={shownCropRect} bounds={viewport} reserveBottom={0}>
      <Dock
        label={t("crop.label")}
        onSelect={cropTool}
        readout={
          showSize && (
            <Tip label={t("originalPixels")} side="top">
              <span className="k-original">
                {dimensions}
                <span className="sr-only">{t("originalPixels")}</span>
                <OriginalStar />
              </span>
            </Tip>
          )
        }
        items={[
          {
            id: "pin",
            disabled: pinning,
            label: t("common:image.pinPart"),
            icon: <Pin size={18} strokeWidth={1.75} trigger="parent" />,
            shortcut: "Enter",
            tone: "primary",
          },
          { id: "redo", label: t("crop.redo"), icon: <RotateCcw size={18} strokeWidth={1.75} trigger="parent" /> },
          {
            id: "cancel",
            label: t("crop.cancel"),
            icon: <XSmall size={18} strokeWidth={1.75} trigger="parent" />,
            shortcut: "Esc",
            tone: "danger",
          },
        ]}
      />
    </FollowDock>
  );
}
