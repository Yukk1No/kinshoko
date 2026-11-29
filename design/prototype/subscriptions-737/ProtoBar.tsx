import { useState, useSyncExternalStore } from "react";
import { CheckSquare, Moon, RotateCcw, SlidersHorizontal, Smartphone, Sun, X } from "lucide-react";
import { Segmented } from "../../../src/ui/Segmented";
import { Switch } from "../../../src/ui/Switch";
import { protoStore } from "./store";

type ChecklistItem = {
  id: string;
  label: string;
  hint: string;
};

const E2E_PATHS: readonly ChecklistItem[] = [
  { id: "p1", label: "1. 首次弹窗 / 取消 / 双标与 Q1 撤销", hint: "点「清空保存目标」后点 W1 心形" },
  { id: "p2", label: "2. 多页托盘解耦 / 测量转圈 / 查看器两格与跳库", hint: "点击 W5 或打开托盘第 1 页" },
  { id: "p3", label: "3. 动图拒绝 / 半成功重试 / 登录失效回滚", hint: "W7 动图、W8/W9 样本及登录开关" },
  { id: "p4", label: "4. 批量队列 / 切页不丢 / 429 熔断快照重试", hint: "多选含 W10 后由底部罗盘 Dock 接管批处理" },
  { id: "p5", label: "5. 罗盘 Dock 伴生微胶囊 / 上拉画师速切与卷首名片", hint: "切换榜单、收藏、画师托盘并测试卷首名片滚动退场" },
  { id: "p6", label: "6. 日夜主题 / 720px 窄窗避让 / 单文件运行", hint: "切换日夜与 720px 窄窗验证无顶栏协同避让与单 HTML" },
];

export function ProtoBar() {
  const snap = useSyncExternalStore(protoStore.subscribe, protoStore.getSnapshot);
  const [open, setOpen] = useState(false);
  const [checkedPaths, setCheckedPaths] = useState<ReadonlySet<string>>(() => new Set());

  const togglePath = (id: string) => {
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="p737-protobar" data-open={open || undefined}>
      {open && (
        <section className="p737-proto-panel" aria-label="原型控制器">
          <header className="p737-proto-head">
            <strong className="k-name">原型调试与验收</strong>
            <button
              type="button"
              className="k-icon-btn is-sm"
              aria-label="收起原型控制面板"
              onClick={() => setOpen(false)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </header>

          <div className="p737-proto-grid">
            <div className="p737-proto-row">
              <span className="k-description">主题与视口</span>
              <div className="p737-proto-controls">
                <Segmented<"light" | "dark">
                  label="主题切换"
                  value={snap.theme}
                  onChange={(t) => protoStore.setTheme(t)}
                  options={[
                    {
                      value: "light",
                      label: (
                        <span className="p737-proto-inline">
                          <Sun size={12} aria-hidden="true" /> 日间
                        </span>
                      ),
                    },
                    {
                      value: "dark",
                      label: (
                        <span className="p737-proto-inline">
                          <Moon size={12} aria-hidden="true" /> 夜间
                        </span>
                      ),
                    },
                  ]}
                />
                <button
                  type="button"
                  className={`k-btn is-sm${snap.narrowPreview ? " is-primary" : ""}`}
                  aria-pressed={snap.narrowPreview}
                  onClick={() => protoStore.setNarrowPreview(!snap.narrowPreview)}
                >
                  <Smartphone size={13} aria-hidden="true" />
                  <span>{snap.narrowPreview ? "720px 中" : "720px 窄窗"}</span>
                </button>
              </div>
            </div>

            <div className="p737-proto-row">
              <label htmlFor="p737-proto-safe" className="k-description">
                安全模式（隐藏 R-18）
              </label>
              <Switch
                id="p737-proto-safe"
                size="sm"
                checked={snap.safeMode}
                onCheckedChange={(on) => protoStore.setSafeMode(on)}
              />
            </div>

            <div className="p737-proto-row">
              <span className="k-description">pixiv 登录状态</span>
              <Segmented<"loggedIn" | "expired">
                label="pixiv 登录状态"
                value={snap.loginState}
                onChange={(v) => protoStore.setLoginState(v)}
                options={[
                  { value: "loggedIn", label: "正常" },
                  { value: "expired", label: "失效" },
                ]}
              />
            </div>

            <div className="p737-proto-row">
              <span className="k-description">保存目标预置</span>
              <div className="p737-proto-controls">
                <button
                  type="button"
                  className="k-btn is-sm"
                  onClick={() => protoStore.resetPixivDestination()}
                >
                  重置为空
                </button>
                <button
                  type="button"
                  className="k-btn is-sm"
                  onClick={() => protoStore.setOfflineRememberedDestination()}
                >
                  设为离线库
                </button>
                <button
                  type="button"
                  className="k-btn is-sm"
                  onClick={() => protoStore.setPixivDestination({ libraryId: "L1", folderId: "F1" })}
                >
                  恢复 L1
                </button>
              </div>
            </div>

            <div className="p737-proto-row">
              <span className="k-description">L4「旧归档」离线状态</span>
              <button
                type="button"
                className="k-btn is-sm"
                onClick={() => {
                  const l4 = snap.libraries.find((l) => l.id === "L4");
                  protoStore.toggleLibraryUnavailable("L4", !(l4?.unavailable ?? true));
                }}
              >
                {snap.libraries.find((l) => l.id === "L4")?.unavailable ? "恢复在线" : "设为离线"}
              </button>
            </div>
          </div>

          <div className="p737-proto-checklist">
            <div className="p737-proto-check-head">
              <span className="k-section-label">6 条端到端验收路径（{checkedPaths.size} / 6）</span>
              <button
                type="button"
                className="k-btn is-sm"
                onClick={() => protoStore.resetDemoSamples()}
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>重置样本</span>
              </button>
            </div>
            <ul>
              {E2E_PATHS.map((item) => {
                const done = checkedPaths.has(item.id);
                return (
                  <li key={item.id}>
                    <label title={item.hint}>
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={() => togglePath(item.id)}
                      />
                      <span>{item.label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      <button
        type="button"
        className="p737-proto-trigger"
        aria-expanded={open}
        aria-label="打开原型控制面板"
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span>原型控制</span>
        {checkedPaths.size > 0 && (
          <span className="p737-proto-badge">
            <CheckSquare size={11} aria-hidden="true" />
            {checkedPaths.size}/6
          </span>
        )}
      </button>
    </div>
  );
}
