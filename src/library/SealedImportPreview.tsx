import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogShell } from "../ui/DialogShell";
import {
  closeImportPreview,
  onSafeModeSetting,
  onWorkspaceChanged,
  openImportPreview,
  readImportPreview,
} from "../ipc";
import { errorText } from "../ipc/commandError";

const MAX_URLS = 24;

type Grid = {
  items: string[];
  observe: (image: HTMLImageElement | null) => void;
};

/**
 * 本次封印重复项的预览（#78 故事 42、43）：只展开这一次导入的重复项，全局安全模式保持开启；
 * 关闭、切换安全模式、工作区变化或窗口隐藏时立即结束并重新遮蔽。界面系统的模态对话框（Base UI）。
 */
export function SealedImportPreview({
  libraryId,
  taskId,
  onClose,
}: {
  libraryId: string;
  taskId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation("importing", { keyPrefix: "sealedPreview" });
  const closePreview = useEffectEvent(onClose);
  const [grid, setGrid] = useState<Grid | null>(null);
  const [hasPreview, setHasPreview] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = useRef<() => void>(null);
  useLayoutEffect(() => {
    let alive = true,
      sessionId: string | null = null;
    const visible = new Set<HTMLImageElement>();
    const urls = new Map<HTMLImageElement, string>();
    const release = (image: HTMLImageElement) => {
      const url = urls.get(image);
      if (!url) return;
      image.style.visibility = "hidden";
      image.removeAttribute("src");
      URL.revokeObjectURL(url);
      urls.delete(image);
    };
    let observer: IntersectionObserver | undefined;
    const dispose = () => {
      if (!alive) return;
      alive = false;
      observer?.disconnect();
      visible.clear();
      for (const image of urls.keys()) release(image);
      // 忽略失败：收尾时关掉预览；界面已经不再读它。
      void closeImportPreview(sessionId).catch(() => {});
    };
    stop.current = dispose;
    const end = () => {
      dispose();
      setGrid(null);
      closePreview();
    };
    const hidden = () => {
      if (document.hidden) end();
    };
    document.addEventListener("visibilitychange", hidden);
    const safe = onSafeModeSetting(end);
    const workspace = onWorkspaceChanged(end);
    setHasPreview(false);
    setGrid(null);
    setProblem(null);
    const fail = (error: unknown) => {
      if (!alive) return;
      dispose();
      setGrid(null);
      setProblem(errorText(error));
    };
    void openImportPreview(libraryId, taskId)
      .then(async (session) => {
        sessionId = session.id;
        if (!alive) {
          await closeImportPreview(session.id);
          return;
        }
        // 只保留一个在途读取，每次返回后按最新可见区选下一张，不排队读取已经滚走的图片。
        let reading = false;
        const fill = async () => {
          if (reading) return;
          reading = true;
          for (const image of visible) {
            if (!alive || urls.size >= MAX_URLS) break;
            if (urls.has(image)) continue;
            const id = session.items[Number(image.dataset.index)];
            const bytes = await readImportPreview(session.id, id);
            if (!alive || !visible.has(image)) continue;
            const url = URL.createObjectURL(new Blob([bytes]));
            urls.set(image, url);
            image.src = url;
            image.style.visibility = "visible";
            setHasPreview(true);
          }
          reading = false;
        };
        observer = new IntersectionObserver((entries) => {
          if (!alive) return;
          for (const entry of entries) {
            const image = entry.target as HTMLImageElement;
            if (entry.isIntersecting) visible.add(image);
            else {
              visible.delete(image);
              release(image);
            }
          }
          void fill().catch(fail);
        });
        setGrid({
          items: session.items,
          observe: (image) => {
            if (image && alive) observer?.observe(image);
          },
        });
      })
      .catch(fail);
    return () => {
      dispose();
      void safe.then((stop) => stop());
      void workspace.then((stop) => stop());
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [libraryId, taskId]);
  // Esc 与关闭按钮经 onOpenChange 关闭；与原来的原生模态框一样，点遮罩不关闭（只在明确关闭或上下文变化时结束）。
  // 卸载时上面的清理结束预览会话并撤销图片。
  return (
    <DialogShell
      open
      purpose="form"
      showClose
      closeLabel={t("close")}
      title={t("title")}
      onOpenChange={(open) => {
        if (!open) {
          stop.current?.();
          setGrid(null);
          onClose();
        }
      }}
      className="sealed-import-preview"
    >
      {problem ? (
        <p className="k-error-text is-boxed" role="alert">
          {t("stopped", { problem })}
        </p>
      ) : (
        (!grid?.items.length || !hasPreview) && (
          <p className="k-description is-spaced" role="status">
            {t("loading")}
          </p>
        )
      )}
      <div className="sealed-import-preview-images">
        {grid?.items.map((id, index) => (
          <img
            key={id}
            ref={grid.observe}
            data-index={index}
            alt={t("alt")}
            style={{ visibility: "hidden", aspectRatio: "auto 1" }}
            onLoad={({ currentTarget: image }) => {
              // 释放 URL 后保留已知比例，避免滚动位置随图片卸载而跳动。
              image.style.aspectRatio = `auto ${image.naturalWidth} / ${image.naturalHeight}`;
            }}
          />
        ))}
      </div>
    </DialogShell>
  );
}
