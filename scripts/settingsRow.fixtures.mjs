import { appStyles } from "./layoutHarness.mjs";

// 按主窗口样式入口的层与次序拼（layoutHarness.mjs 的 appStyles）。
const STYLES = appStyles([
  "src/styles/tokens.css",
  "src/styles/tokens-materials.css",
  "src/styles/base.css",
  "src/ui/ui.css",
  "src/ui/ui-dock.css",
  "src/ui/fields.css",
  "src/ui/scroll-area.css",
  "src/ui/paper-controls.css",
  "src/settings/settings.css",
  "src/backup/backup-file.css",
]);

export const FIXTURE_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
${STYLES}
</style></head><body>
<div class="k-dialog k-settings-dialog">
  <section class="k-settings">
    <div class="k-set-body">
      <nav class="k-set-nav">
        <h2 class="k-title">Settings</h2>
        <div class="k-scroll k-set-tabs-area" data-lane="menu" data-overflow>
        <div class="k-set-tabs" data-k-scroll-viewport style="overflow-y:scroll">
          <button type="button" class="k-set-tab"><span class="k-list-icon">I</span><span class="k-label">Auto-tagging</span></button>
          <button type="button" class="k-set-tab"><span class="k-list-icon">I</span><span class="k-label">Subscriptions</span></button>
        </div>
        </div>
      </nav>
      <div class="k-set-page">
      <div class="k-scroll k-set-main-area">
        <div class="k-set-main" data-k-scroll-viewport>
          <div class="k-set-group"><ul class="k-list k-tray k-set-list">
            <li class="k-list-row k-set-row is-runtime-display" data-case="diag-runtime" data-meta-beside="1280,1106,1024">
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
                  <div class="k-seg is-paper" role="radiogroup" aria-label="安全模式范围">
                    <span class="k-seg-thumb" aria-hidden="true" hidden></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">轻度及以上</span></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">敏感及以上</span></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">仅成人</span></span>
                  </div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="safety-scope-en">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">Safe mode scope</div></div>
                <div class="k-list-end">
                  <div class="k-seg is-paper" role="radiogroup" aria-label="Safe mode scope">
                    <span class="k-seg-thumb" aria-hidden="true" hidden></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">Mild+</span></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">Sensitive+</span></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">Adult only</span></span>
                  </div>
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
                  <textarea class="k-key-recorder" rows="1" placeholder="按下新的组合键…" readonly></textarea>
                  <button type="button" class="k-btn is-sm"><span class="k-label">取消</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row is-recording" data-case="keys-recording-en">
              <div class="k-set-row-main">
                <div class="k-list-text"><div class="k-list-title">Screenshot</div></div>
                <div class="k-list-end">
                  <textarea class="k-key-recorder" rows="1" placeholder="Press a new key combination…" readonly></textarea>
                  <button type="button" class="k-btn is-sm"><span class="k-label">Cancel</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-target">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">备份位置</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">还没选</span>
                  <button type="button" class="k-btn is-sm"><span class="k-label">选择…</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-last">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">上次备份</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">还没有备份</span>
                  <button type="button" class="k-btn is-sm is-primary"><span class="k-label">备份</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="backup-scope">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">备份范围</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">约 0 B</span>
                  <button type="button" class="k-select"><span class="k-select-value">全部图库</span></button>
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
            <li class="k-list-row k-set-row" data-case="update-version">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">当前版本</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">Kinshoko 1.2.0-beta.1</span>
                  <span class="k-pill is-ok"><span class="k-label">已是最新</span></span>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="update-channel">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">版本类型</div></div>
                <div class="k-list-end">
                  <div class="k-seg is-paper" role="radiogroup" aria-label="版本类型">
                    <span class="k-seg-thumb" aria-hidden="true" hidden></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">正式版</span></span>
                    <span role="radio" class="k-seg-item"><span class="k-label k-name k-seg-label">测试版</span></span>
                  </div>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row" data-case="autotag-status">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">状态</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">显卡不可用：没有独立显卡，改用 CPU 需下载 1.8 GB</span>
                  <button type="button" class="k-btn is-sm is-primary"><span class="k-label">下载</span></button>
                </div>
              </div>
            </li>
            <li class="k-list-row k-set-row is-tagging-status" data-case="autotag-downloading-en">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">Status</div></div>
          <div class="k-list-end">
            <span class="k-list-meta">Downloading the model 37% (688 MB / 1.8 GB)</span>
            <button type="button" class="k-btn is-sm"><span class="k-label">Pause</span></button>
            <button type="button" class="k-btn is-sm"><span class="k-label">Cancel download</span></button>
          </div>
        </div>
      </li>
      <li class="k-list-row k-set-row" data-case="autotag-resume-en">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">Status</div></div>
          <div class="k-list-end">
            <span class="k-list-meta">Graphics card unavailable: There's no dedicated graphics card. Using the CPU requires downloading 1.8 GB</span>
            <button type="button" class="k-btn is-sm is-primary"><span class="k-label">Resume download (8% done)</span></button>
          </div>
        </div>
      </li>
      <li class="k-list-row k-set-row" data-case="autotag-package-en">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">Model package</div></div>
          <div class="k-list-end">
            <button type="button" class="k-btn is-sm"><span class="k-label">Import model package…</span></button>
          </div>
        </div>
      </li>
      <li class="k-list-row k-set-row" data-case="backup-confirm-en">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">Preferences</div></div>
          <div class="k-list-end">
            <button type="button" class="k-btn is-sm"><span class="k-label">Restore…</span></button>
          </div>
        </div>
        <div class="k-set-row-below" data-open>
          <div class="k-set-row-below-clip">
            <div class="k-set-row-below-body">
              <div role="group" aria-label="Replace preferences">
                <div class="backup-replace">
                  <p class="k-risk-note"><svg class="k-warn-icon" width="14" height="14" aria-hidden="true"></svg><span>Replaces: name preferences, app vocabulary, tag groups, similarity rules, shortcuts, Safe mode, tag appearance and viewer background.</span></p>
                  <p>Name preferences and similarity rules not in the backup are deleted. Originals, notes, tags, ratings and folders in your libraries don't change.</p>
                  <p>Safe mode after restoring: <strong>Off (adult reference images can be shown)</strong>.</p>
                </div>
                <div class="settings-actions">
                  <button type="button" class="k-btn is-sm is-primary"><span class="k-label">Replace preferences</span></button>
                  <button type="button" class="k-btn is-sm"><span class="k-label">Cancel</span></button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </li>
      <li class="k-list-row k-set-row" data-case="update-version-en">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">Current version</div></div>
          <div class="k-list-end">
            <span class="k-list-meta">Kinshoko 1.2.0-beta.1</span>
            <span class="k-pill is-ok"><span class="k-label">Up to date</span></span>
          </div>
        </div>
      </li>
      <li class="k-list-row k-set-row" data-case="subscriptions-account-en">
        <div class="k-set-row-main">
          <span class="k-list-icon">I</span>
          <div class="k-list-text"><div class="k-list-title">Account</div></div>
          <div class="k-list-end">
            <span class="k-list-meta">Not signed in yet</span>
            <span class="k-pill is-warn"><span class="k-label">Needs attention</span></span>
          </div>
        </div>
      </li>
      <li class="k-list-row k-set-row" data-case="autotag-hardware">
              <div class="k-set-row-main">
                <span class="k-list-icon">I</span>
                <div class="k-list-text"><div class="k-list-title">硬件加速</div></div>
                <div class="k-list-end">
                  <span class="k-list-meta">自动：显卡不可用，改用 CPU</span>
                  <button type="button" class="k-select"><span class="k-select-value">自动</span></button>
                </div>
              </div>
            </li>
          </ul></div>
        </div>
      </div>
      </div>
    </div>
  </section>
</div>
</body></html>`;

export const COMBINED_RUNTIME_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
${STYLES}
</style></head><body>
  <div class="k-set-group" style="width: 152px; padding: 0;">
    <ul class="k-list k-tray k-set-list" style="width: 100%;">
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
