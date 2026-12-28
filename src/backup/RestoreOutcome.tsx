import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Check, LayoutDashboard, Library, Settings, TriangleAlert } from "kubai-icons-react/line";
import type { RestoreReport } from "../bindings/RestoreReport";
import { groupLabel } from "../desktop/groupLabel";
import { describeCommandError } from "../ipc/commandError";
import { PathText } from "../ui/PathText";
import { StatusPill } from "../ui/SettingsList";
import { WarnIcon } from "../ui/WarnIcon";

/** 偏好设置的结果：`problems` 是已替换但没完全生效的部分。 */
export type SettingsOutcome = { ok: true; problems: string[] } | { ok: false; error: string };

/**
 * 恢复结束后的一页，备份文件与备份文件夹共用：最上面一句话说结果，下面一样东西一行，右边一列是它现在的状态。
 * 做完的状态用次要文字色，还差一步的用警告胶囊，一眼看得到差在哪一行；原因写在那一组的最后一行。
 * 按钮归外面：对话框放在底栏右下，设置行里经 `action` 跟在原因后面。
 */
export function RestoreOutcome({
  report,
  settings = null,
  reason,
  again = false,
  action,
}: {
  report: RestoreReport | null;
  settings?: SettingsOutcome | null;
  /** 有图库还没加入列表时，为什么。 */
  reason?: string | null;
  /** 又试过一次、仍没加入：每一行的状态跟着换，看得出刚才点上了。 */
  again?: boolean;
  action?: ReactNode;
}) {
  const { t } = useTranslation("backup", { keyPrefix: "outcome" });
  const check = report?.check;
  const problems = check ? [...check.originals.problems, ...check.curation.problems, ...check.groups.problems] : [];
  const waiting = new Set(report?.unregistered?.libraries.map((l) => l.id));
  const libraries = report?.libraries ?? [];
  const groups = report?.groups ?? [];
  const attention = problems.length > 0 || (report === null && settings?.ok === false);
  const title = libraries.length
    ? t("libraries", { count: libraries.length })
    : groups.length
      ? t("groups", { count: groups.length })
      : settings && !settings.ok
        ? t("settingsFailed")
        : t("settings");
  return (
    <section className="restore-outcome" aria-label={t("label")}>
      <header className="restore-outcome-head" role={problems.length > 0 ? "alert" : "status"}>
        <span className={`restore-outcome-mark${attention ? " is-warn" : ""}`} aria-hidden="true">
          {attention ? (
            <TriangleAlert size={18} strokeWidth={1.75} trigger="none" />
          ) : (
            <Check size={18} strokeWidth={2} trigger="none" />
          )}
        </span>
        <div>
          <p className="k-title">{title}</p>
          {check && (
            <p className="k-list-desc">
              {t(
                libraries.length === 0 && groups.length > 0
                  ? problems.length
                    ? "groupsWithProblems"
                    : "groupsChecked"
                  : problems.length
                    ? "checkedWithProblems"
                    : "checked",
                {
                  originals: check.originals.checked,
                  count: problems.length,
                },
              )}
            </p>
          )}
        </div>
      </header>
      {problems.length > 0 && (
        <ul className="k-list k-tray" aria-label={t("problems")}>
          {problems.map((problem, i) => (
            <li key={i} className="k-list-row">
              <p className="k-list-desc is-warn">
                <WarnIcon />
                {describeCommandError(problem)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {libraries.length > 0 && (
        <ul className="k-list k-tray" aria-label={t("libraryList")}>
          {libraries.map(({ library }) => (
            <OutcomeRow
              key={library.id}
              icon={<Library size={16} strokeWidth={1.75} trigger="none" />}
              title={library.name}
              detail={<PathText path={library.root} />}
              status={waiting.has(library.id) ? null : t("added")}
              pending={t(again ? "stillNotAdded" : "notAdded")}
            />
          ))}
          {waiting.size > 0 && reason && (
            <li className="k-list-row restore-outcome-reason" role="alert">
              <p className="k-list-desc is-warn">
                <WarnIcon />
                {reason}
              </p>
              {action && <div className="k-list-end">{action}</div>}
            </li>
          )}
        </ul>
      )}
      {(groups.length > 0 || settings) && (
        <ul className="k-list k-tray" aria-label={t("others")}>
          {groups.length > 0 && (
            <OutcomeRow
              icon={<LayoutDashboard size={16} strokeWidth={1.75} trigger="none" />}
              title={t("groupRow")}
              detail={groups.map(groupLabel).join(t("separator"))}
              status={t("restored")}
            />
          )}
          {settings && (
            <OutcomeRow
              icon={<Settings size={16} strokeWidth={1.75} trigger="none" />}
              title={t("settingsRow")}
              detail={settings.ok ? settings.problems.join(t("reasonSeparator")) : settings.error}
              warn={!settings.ok || settings.problems.length > 0}
              status={settings.ok ? t("restored") : null}
              pending={t("notRestored")}
            />
          )}
        </ul>
      )}
    </section>
  );
}

/** `status` 为空表示还没做成，换成写着 `pending` 的警告胶囊。 */
function OutcomeRow({
  icon,
  title,
  detail,
  warn = false,
  status,
  pending,
}: {
  icon: ReactNode;
  title: string;
  detail?: ReactNode;
  warn?: boolean;
  status: string | null;
  pending?: string;
}) {
  return (
    <li className="k-list-row">
      <span className="k-list-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="k-list-text">
        <div className="k-list-title">{title}</div>
        {detail && <p className={`k-list-desc${warn ? " is-warn" : ""}`}>{detail}</p>}
      </div>
      <div className="k-list-end">
        {status === null ? (
          <StatusPill tone="warn">{pending}</StatusPill>
        ) : (
          <span className="k-list-meta restore-outcome-done">
            <Check size={14} strokeWidth={1.75} trigger="none" aria-hidden="true" />
            {status}
          </span>
        )}
      </div>
    </li>
  );
}
