import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const readCss = (rel) => readFileSync(resolve(ROOT, rel), "utf8");

const SHARED_CSS = `
@layer tokens, base, ui, layout, feature;
@layer tokens { ${readCss("src/styles/tokens.css")} }
@layer base { ${readCss("src/styles/base.css")} }
@layer ui { ${readCss("src/ui/ui.css")}\n${readCss("src/ui/ui-dock.css")}\n${readCss("src/ui/fields.css")} }
`;

export const FIXTURE_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
${SHARED_CSS}
@layer feature { ${readCss("src/settings/settings.css")} }
</style></head><body>
<div class="k-dialog k-settings-dialog">
  <section class="k-settings">
    <div class="k-set-body">
      <nav class="k-set-nav"><h2 class="k-title">Settings</h2></nav>
      <div class="k-dialog-height k-set-main">
        <div class="k-set-page">
          <div class="k-set-group"><ul class="k-list k-set-list">
            <li class="k-list-row k-set-row" data-case="diag-runtime" data-meta-beside="1280,1106,1024">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">图片显示</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">WebView2 158.0.4370.45</span>
                  <span class="k-pill is-ok"><span class="k-label">正常</span></span>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="diag-recheck">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">重新检查</div></div>
                <div class="k-list-end"><button type="button" class="k-btn is-sm"><span class="k-label">检查</span></button></div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="diag-report">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">诊断信息</div></div>
                <div class="k-list-end">
                  <button type="button" class="k-btn is-sm"><span class="k-label">查看</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">存成文件…</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="diag-runlog">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">运行日志</div></div>
                <div class="k-list-end"><button type="button" role="switch" class="k-switch"><span class="k-switch-thumb"></span></button></div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-safemode">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">安全模式</div></div>
                <div class="k-list-end">
                  <span class="k-keys"><kbd class="k-key">Ctrl</kbd><kbd class="k-key">Shift</kbd><kbd class="k-key">S</kbd></span>
                  <button type="button" role="switch" class="k-switch"><span class="k-switch-thumb"></span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-scope">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">安全模式范围</div></div>
                <div class="k-list-end">
                  <div class="k-seg"><button type="button" class="k-seg-item">轻度及以上</button><button type="button" class="k-seg-item">敏感及以上</button><button type="button" class="k-seg-item">仅成人</button></div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-scope-en">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">Safe Mode scope</div></div>
                <div class="k-list-end">
                  <div class="k-seg"><button type="button" class="k-seg-item">Sensitive</button><button type="button" class="k-seg-item">Questionable</button><button type="button" class="k-seg-item">Explicit</button></div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="keys-shortcut">
              <div class="k-set-row-main">
                <div class="k-list-text"><div class="k-list-title">截图</div></div>
                <div class="k-list-end">
                  <span class="k-keys"><kbd class="k-key">Ctrl</kbd><kbd class="k-key">Shift</kbd><kbd class="k-key">A</kbd></span>
                  <button type="button" class="k-btn is-sm is-quiet"><span class="k-label">清除</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">更换</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row is-recording" data-case="keys-recording">
              <div class="k-set-row-main">
                <div class="k-list-text"><div class="k-list-title">截图</div></div>
                <div class="k-list-end">
                  <input class="k-key-recorder" placeholder="按下新的组合键…" readonly />
                  <button type="button" class="k-btn is-sm"><span class="k-label">取消</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-estimate" data-meta-beside="1280,1106,1024">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">上次备份</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">预计 12.3 MB</span>
                  <button type="button" class="k-btn is-sm is-primary"><span class="k-label">立即备份</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-app">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">偏好备份</div></div>
                <div class="k-list-end">
                  <button type="button" class="k-btn is-sm"><span class="k-label">恢复</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">导出</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="update-version" data-meta-beside="1280,1106,1024">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">当前版本</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">Kinshoko 1.2.0-beta.1</span>
                  <button type="button" class="k-btn is-sm"><span class="k-label">检查更新</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="update-channel">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">更新通道</div></div>
                <div class="k-list-end">
                  <div class="k-seg"><button type="button" class="k-seg-item">稳定版</button><button type="button" class="k-seg-item">测试版</button></div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="autotag-status" data-meta-beside="1280,1106,1024">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">状态</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">CPU，内存约 4.7 GB，需下载 1.8 GB</span>
                  <button type="button" class="k-btn is-sm is-primary"><span class="k-label">下载</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="autotag-hardware" data-meta-beside="1280,1106">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">硬件加速</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">CPU（自动）</span>
                  <button type="button" class="k-select"><span class="k-select-label">自动</span></button>
                </div>
              </div>
            </li>
          </ul></div>
        </div>
      </div>
    </div>
  </section>
</div>
</body></html>`;

export const COMBINED_RUNTIME_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
${SHARED_CSS}
@layer feature {
  .is-runtime-display > .k-set-row-main { flex-wrap: wrap; row-gap: 4px; }
  .is-runtime-display > .k-set-row-main > .k-list-text { min-width: min(12em, 100% - 40px); }
  .is-runtime-display > .k-set-row-main > .k-list-end { max-width: 100%; margin-inline-start: auto; flex-wrap: wrap; justify-content: flex-end; row-gap: 4px; }
  .is-runtime-display .k-list-meta { flex: 1 1 min-content; overflow-wrap: break-word; }
  ${readCss("src/settings/settings.css")}
}
</style></head><body>
  <div class="k-set-group" style="width: 152px; padding: 0;">
    <ul class="k-list k-set-list" style="width: 100%;">
      <li class="k-list-row k-set-row is-runtime-display">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">图片显示</div></div>
          <div class="k-list-end">
            <span class="k-list-meta">WebView2 <span class="ver">158.0.4370.45</span></span>
            <span class="k-pill is-ok"><span class="k-label">正常</span></span>
          </div>
        </div>
      </li>
    </ul>
  </div>
</body></html>`;
