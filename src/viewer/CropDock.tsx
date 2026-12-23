import type { Region } from "../bindings/Region";
import { type CssRect } from "./crop";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Pin,
  Plus,
  RotateCcw,
  Sliders,
  XSmall,
} from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { Dock } from "../ui/Dock";
import { Tip } from "../ui/Tip";
import { FollowDock } from "../ui/FollowDock";
import { OriginalStar } from "../ui/OriginalStar";
import { DOCK_RESERVE } from "./ViewerParts";

// 框选后跟随选区的 dock，原样从 Viewer.tsx 移出。

type Props = {
  shownCropRect: CssRect;
  crop: Region;
  viewport: { width: number; height: number; left: number; top: number; dpr: number };
  cropTool: (id: string, member?: string) => void;
  pinning: boolean;
};

export function CropDock({ shownCropRect, crop, viewport, cropTool, pinning }: Props) {
  const { t } = useTranslation(["viewer", "common"]);
  return (
    <FollowDock anchor={shownCropRect} bounds={viewport} reserveBottom={DOCK_RESERVE}>
      <Dock
        label={t("crop.label")}
        onSelect={cropTool}
        readout={
          <Tip label={t("originalPixels")} side="top">
            <span className="k-original">
              {crop.width} × {crop.height}
              <span className="sr-only">{t("originalPixels")}</span>
              <OriginalStar />
            </span>
          </Tip>
        }
        items={[
          {
            id: "adjust",
            label: t("crop.adjust"),
            icon: <Sliders size={18} strokeWidth={1.75} trigger="parent" />,
            disabled: pinning,
            trayKeepOpen: true,
            tray: [
              {
                id: "moveLeft",
                label: t("crop.moveLeft"),
                icon: <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />,
              },
              {
                id: "moveUp",
                label: t("crop.moveUp"),
                icon: <ArrowUp size={16} strokeWidth={1.75} trigger="parent" />,
              },
              {
                id: "moveDown",
                label: t("crop.moveDown"),
                icon: <ArrowDown size={16} strokeWidth={1.75} trigger="parent" />,
              },
              {
                id: "moveRight",
                label: t("crop.moveRight"),
                icon: <ArrowRight size={16} strokeWidth={1.75} trigger="parent" />,
              },
              {
                id: "narrow",
                label: t("crop.narrow"),
                icon: (
                  <span className="viewer-step-icon" aria-hidden="true">
                    <MoveHorizontal size={14} strokeWidth={1.75} trigger="parent" />
                    <Minus size={11} strokeWidth={2} trigger="none" />
                  </span>
                ),
              },
              {
                id: "widen",
                label: t("crop.widen"),
                icon: (
                  <span className="viewer-step-icon" aria-hidden="true">
                    <MoveHorizontal size={14} strokeWidth={1.75} trigger="parent" />
                    <Plus size={11} strokeWidth={2} trigger="none" />
                  </span>
                ),
              },
              {
                id: "shorter",
                label: t("crop.shorter"),
                icon: (
                  <span className="viewer-step-icon" aria-hidden="true">
                    <MoveVertical size={14} strokeWidth={1.75} trigger="parent" />
                    <Minus size={11} strokeWidth={2} trigger="none" />
                  </span>
                ),
              },
              {
                id: "taller",
                label: t("crop.taller"),
                icon: (
                  <span className="viewer-step-icon" aria-hidden="true">
                    <MoveVertical size={14} strokeWidth={1.75} trigger="parent" />
                    <Plus size={11} strokeWidth={2} trigger="none" />
                  </span>
                ),
              },
            ],
          },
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
