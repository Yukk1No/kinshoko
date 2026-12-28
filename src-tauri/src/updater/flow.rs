//! 更新流程（#326）：状态、可安装对象、检查凭据与安装领取由 [`UpdateFlow`] 一个持有，内部一把锁。
//!
//! 命令只需要“领凭据 → 联网 → 交回结果”：联网在锁外，每个方法在锁内做完就返回。
//!
//! 调用方得到的保证：
//!
//! - 可安装对象只来自仍然有效的那次检查。换通道会作废进行中的检查和已查到的对象。
//! - 同通道并发检查只接受最后**发起**的那次（latest-check-wins），与完成先后无关。
//! - 检查途中保留上一次的状态与对象，被接受的结果回来时一起换。
//! - 不在安装中时，状态是 `Available` ⇔ 有可安装对象。
//! - 安装只领取界面显示的那个版本；可安装对象已经换成别的就拒绝，不会装上画师没有确认的版本。
//! - 同一时间只有一次安装在下载；领取被放下（失败、中断、future 被丢弃或 panic）后，对象还在就能重试。
//!
//! 对可安装对象 `U` 泛型：生产代码里是 `tauri_plugin_updater::Update`，测试里是 `&'static str`。

use std::sync::Mutex;

use kinshoko_core::UpdateStatus;
use kinshoko_core::error_projection::ErrorKind;

use crate::sync::lock;

/// 一次检查的凭据。`begin_check` 发出，`complete_check` 凭它交回结果。
/// 先领凭据，再读通道：读完之后换了通道，凭据一定已经作废。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct CheckTicket(u64);

/// 插件 `check()` 的结果，由 adapter 映射过来。
pub(super) enum CheckResult<U> {
    Available {
        update: U,
        version: String,
        notes: Option<String>,
    },
    UpToDate,
    Failed,
}

/// `begin_install` 拒绝领取的原因。
#[derive(Debug, PartialEq, Eq)]
pub(super) enum InstallRefused {
    /// 已有一次安装在下载。
    Installing,
    /// 没有可安装的对象，或它已经不是请求的版本。
    NotPending,
}

/// 更新流程：状态、可安装对象、检查凭据与安装领取由它一个持有，内部一把锁。
/// 每个方法都在锁内做完就返回，不在锁内 await。
pub(super) struct UpdateFlow<U> {
    inner: Mutex<FlowState<U>>,
}

struct FlowState<U> {
    status: UpdateStatus,
    /// 可安装对象。不在安装中时，有它 ⇔ `status` 是 `Available`。
    offer: Option<U>,
    /// 最近发出的凭据；换通道也加一。只有等于它的凭据交回的结果才被接受。
    latest: u64,
    /// 有一次安装已被领取、还没放下。
    installing: bool,
}

impl<U: Clone> UpdateFlow<U> {
    pub fn new(initial: UpdateStatus) -> Self {
        UpdateFlow {
            inner: Mutex::new(FlowState {
                status: initial,
                offer: None,
                latest: 0,
                installing: false,
            }),
        }
    }

    /// 此刻的状态；检查途中是上一次被接受的结果。
    pub fn status(&self) -> UpdateStatus {
        lock(&self.inner).status.clone()
    }

    /// 构建不允许自动更新：清掉对象，状态回到 `initial`，返回它。
    pub fn disable(&self, initial: UpdateStatus) -> UpdateStatus {
        let mut state = lock(&self.inner);
        state.offer = None;
        state.status = initial;
        state.status.clone()
    }

    /// 开始一次检查：发出新凭据，之前发出的凭据全部作废。不改状态，不清对象。
    ///
    /// 先领凭据，再读通道：读完之后换了通道，这张凭据一定已经作废，旧通道的结果不会被接受。
    pub fn begin_check(&self) -> CheckTicket {
        let mut state = lock(&self.inner);
        state.latest += 1;
        CheckTicket(state.latest)
    }

    /// 交回检查结果。凭据仍是最新的才接受：
    /// - `Available` 设状态并换上对象；
    /// - `UpToDate` / `Failed` 设状态并清掉对象。
    ///
    /// 凭据已作废时什么都不改。两种情况都返回此刻的状态，命令原样交给界面。
    pub fn complete_check(&self, ticket: CheckTicket, result: CheckResult<U>) -> UpdateStatus {
        let mut state = lock(&self.inner);
        if ticket.0 != state.latest {
            return state.status.clone();
        }
        let (status, offer) = match result {
            CheckResult::Available {
                update,
                version,
                notes,
            } => (UpdateStatus::Available { version, notes }, Some(update)),
            CheckResult::UpToDate => (UpdateStatus::UpToDate, None),
            CheckResult::Failed => (
                UpdateStatus::Failed {
                    message: ErrorKind::UpdateCheckFailed,
                },
                None,
            ),
        };
        state.status = status;
        state.offer = offer;
        state.status.clone()
    }

    /// 通道可能变了：作废所有凭据，清掉对象，状态回到 `initial`。不影响已领走的安装。
    pub fn channel_changed(&self, initial: UpdateStatus) {
        let mut state = lock(&self.inner);
        state.latest += 1;
        state.offer = None;
        state.status = initial;
    }

    /// 领取安装 `version`：已有一次在下载时 `Installing`，没有对象或对象是别的版本时 `NotPending`。
    /// 核对与领取在同一次加锁里，中间不会换成别的对象。
    /// 对象留在流程里（复制一份交出），失败后可以直接重试。
    pub fn begin_install(&self, version: &str) -> Result<InstallClaim<'_, U>, InstallRefused> {
        let mut state = lock(&self.inner);
        if state.installing {
            return Err(InstallRefused::Installing);
        }
        let confirmed = matches!(
            &state.status,
            UpdateStatus::Available { version: offered, .. } if offered == version
        );
        let Some(update) = state.offer.clone().filter(|_| confirmed) else {
            return Err(InstallRefused::NotPending);
        };
        state.installing = true;
        Ok(InstallClaim { flow: self, update })
    }
}

/// 已领取的安装。Drop 即“安装没有交给安装程序”（失败、中断、future 被丢弃或 panic）：放开领取。
/// 立项时写的 `installation_failed` 就是 drop 它。
pub(super) struct InstallClaim<'a, U> {
    flow: &'a UpdateFlow<U>,
    update: U,
}

impl<U> InstallClaim<'_, U> {
    /// 领取时复制出的可安装对象。
    pub fn update(&self) -> &U {
        &self.update
    }
}

impl<U> Drop for InstallClaim<'_, U> {
    fn drop(&mut self) {
        // 可能在 panic 展开途中运行，锁中毒也照常放开。
        lock(&self.flow.inner).installing = false;
    }
}

#[cfg(test)]
mod tests {
    use std::panic::{AssertUnwindSafe, catch_unwind};

    use super::*;

    type Flow = UpdateFlow<&'static str>;

    fn flow() -> Flow {
        UpdateFlow::new(UpdateStatus::Unchecked)
    }

    fn available(update: &'static str) -> CheckResult<&'static str> {
        CheckResult::Available {
            update,
            version: update.to_owned(),
            notes: None,
        }
    }

    fn status_available(version: &str) -> UpdateStatus {
        UpdateStatus::Available {
            version: version.to_owned(),
            notes: None,
        }
    }

    fn status_failed() -> UpdateStatus {
        UpdateStatus::Failed {
            message: ErrorKind::UpdateCheckFailed,
        }
    }

    /// 状态里写着的可安装版本，即界面此刻显示的；没有时给一个不存在的版本。
    fn shown(flow: &Flow) -> String {
        match flow.status() {
            UpdateStatus::Available { version, .. } => version,
            _ => "none".to_owned(),
        }
    }

    /// 按界面显示的版本领取一次安装，返回领到的对象，随即放下。
    fn install(flow: &Flow) -> Result<&'static str, InstallRefused> {
        flow.begin_install(&shown(flow))
            .map(|claim| *claim.update())
    }

    /// 领取一次安装并持有；领不到时测试失败。
    fn hold(flow: &Flow) -> InstallClaim<'_, &'static str> {
        match flow.begin_install(&shown(flow)) {
            Ok(claim) => claim,
            Err(refused) => panic!("install refused: {refused:?}"),
        }
    }

    /// 检查到 `update` 并被接受。
    fn checked(flow: &Flow, update: &'static str) {
        let ticket = flow.begin_check();
        flow.complete_check(ticket, available(update));
    }

    // 测试 1：A、B 先后发起，B 先交回 v2，A 后交回 v1 → 留下 v2，A 拿到的也是 v2 的状态。
    #[test]
    fn earlier_check_finishing_last_does_not_replace_the_later_offer() {
        let flow = flow();
        let a = flow.begin_check();
        let b = flow.begin_check();
        assert_eq!(
            flow.complete_check(b, available("v2")),
            status_available("v2")
        );
        assert_eq!(
            flow.complete_check(a, available("v1")),
            status_available("v2")
        );
        assert_eq!(flow.status(), status_available("v2"));
        assert_eq!(install(&flow), Ok("v2"));
    }

    // 测试 2：A、B 先后发起，B 先交回 Available，A 后交回已最新或失败 → 仍可安装 B。
    #[test]
    fn earlier_check_finishing_last_cannot_hide_the_later_offer() {
        for late in [CheckResult::UpToDate, CheckResult::Failed] {
            let flow = flow();
            let a = flow.begin_check();
            let b = flow.begin_check();
            flow.complete_check(b, available("v2"));
            assert_eq!(flow.complete_check(a, late), status_available("v2"));
            assert_eq!(flow.status(), status_available("v2"));
            assert_eq!(install(&flow), Ok("v2"));
        }
    }

    // 测试 3：A、B 先后发起，A 先交回 Available → 不接受，返回检查前的状态；
    // B 交回已最新 → 已最新，没有可安装对象。
    #[test]
    fn earlier_check_finishing_first_is_dropped_and_the_later_one_decides() {
        let flow = flow();
        let a = flow.begin_check();
        let b = flow.begin_check();
        assert_eq!(
            flow.complete_check(a, available("v1")),
            UpdateStatus::Unchecked
        );
        assert_eq!(install(&flow), Err(InstallRefused::NotPending));
        assert_eq!(
            flow.complete_check(b, CheckResult::UpToDate),
            UpdateStatus::UpToDate
        );
        assert_eq!(install(&flow), Err(InstallRefused::NotPending));
    }

    // 测试 4：检查途中换通道 → 迟到的结果不接受，状态是初始状态，没有可安装对象。
    #[test]
    fn channel_change_drops_the_check_in_flight() {
        for late in [available("old"), CheckResult::UpToDate, CheckResult::Failed] {
            let flow = flow();
            checked(&flow, "v1");
            let ticket = flow.begin_check();
            flow.channel_changed(UpdateStatus::Unchecked);
            assert_eq!(flow.status(), UpdateStatus::Unchecked);
            assert_eq!(flow.complete_check(ticket, late), UpdateStatus::Unchecked);
            assert_eq!(flow.status(), UpdateStatus::Unchecked);
            assert_eq!(install(&flow), Err(InstallRefused::NotPending));
        }
    }

    // 换通道后的新检查照常被接受。
    #[test]
    fn check_after_channel_change_is_accepted() {
        let flow = flow();
        let old = flow.begin_check();
        flow.channel_changed(UpdateStatus::Unchecked);
        let new = flow.begin_check();
        assert_eq!(
            flow.complete_check(new, available("beta")),
            status_available("beta")
        );
        assert_eq!(
            flow.complete_check(old, available("stable")),
            status_available("beta")
        );
        assert_eq!(install(&flow), Ok("beta"));
    }

    // 测试 5：领取后再领 → Installing；放下后能再领，对象还在，状态仍是 Available。
    #[test]
    fn only_one_install_at_a_time_and_a_dropped_claim_can_retry() {
        let flow = flow();
        checked(&flow, "v2");
        let claim = hold(&flow);
        assert_eq!(*claim.update(), "v2");
        assert!(matches!(
            flow.begin_install("v2"),
            Err(InstallRefused::Installing)
        ));
        assert_eq!(flow.status(), status_available("v2"));
        drop(claim);
        assert_eq!(flow.status(), status_available("v2"));
        assert_eq!(install(&flow), Ok("v2"));
    }

    // 安装途中 panic：领取随展开放下，之后可以重试。
    #[test]
    fn a_panic_during_install_releases_the_claim() {
        let flow = flow();
        checked(&flow, "v2");
        let result = catch_unwind(AssertUnwindSafe(|| {
            let _claim = hold(&flow);
            panic!("download interrupted");
        }));
        assert!(result.is_err());
        assert_eq!(install(&flow), Ok("v2"));
    }

    // 测试 6：持有领取时换通道 → 放下后没有可安装对象，状态是初始状态。
    #[test]
    fn channel_change_during_install_clears_the_offer_for_after() {
        let flow = flow();
        checked(&flow, "v2");
        let claim = hold(&flow);
        flow.channel_changed(UpdateStatus::Unchecked);
        assert_eq!(*claim.update(), "v2", "the claimed copy is unaffected");
        assert!(matches!(
            flow.begin_install("v2"),
            Err(InstallRefused::Installing)
        ));
        drop(claim);
        assert_eq!(flow.status(), UpdateStatus::Unchecked);
        assert_eq!(install(&flow), Err(InstallRefused::NotPending));
    }

    // 测试 7：禁用清掉对象，状态回到给定的初始状态。
    #[test]
    fn disable_clears_the_offer() {
        let flow = flow();
        checked(&flow, "v2");
        let initial = UpdateStatus::Manual {
            message: ErrorKind::UpdateCheckFailed,
        };
        assert_eq!(flow.disable(initial.clone()), initial);
        assert_eq!(flow.status(), initial);
        assert_eq!(install(&flow), Err(InstallRefused::NotPending));
    }

    // 已是最新、检查失败都清掉上一次的对象。
    #[test]
    fn up_to_date_and_failed_clear_the_previous_offer() {
        for (result, expected) in [
            (CheckResult::UpToDate, UpdateStatus::UpToDate),
            (CheckResult::Failed, status_failed()),
        ] {
            let flow = flow();
            checked(&flow, "v1");
            let ticket = flow.begin_check();
            assert_eq!(flow.complete_check(ticket, result), expected);
            assert_eq!(flow.status(), expected);
            assert_eq!(install(&flow), Err(InstallRefused::NotPending));
        }
    }

    // 检查失败后重新检查，查到更新就能安装。
    #[test]
    fn recheck_after_failure_can_install() {
        let flow = flow();
        let ticket = flow.begin_check();
        assert_eq!(
            flow.complete_check(ticket, CheckResult::Failed),
            status_failed()
        );
        assert_eq!(install(&flow), Err(InstallRefused::NotPending));
        checked(&flow, "v2");
        assert_eq!(install(&flow), Ok("v2"));
    }

    // 界面还显示旧版本时，可安装对象已经换成别的：拒绝，不会装上画师没有确认的版本。
    #[test]
    fn install_is_refused_when_the_offer_is_no_longer_the_confirmed_version() {
        let flow = flow();
        checked(&flow, "stable");
        flow.channel_changed(UpdateStatus::Unchecked);
        checked(&flow, "beta");
        assert!(matches!(
            flow.begin_install("stable"),
            Err(InstallRefused::NotPending)
        ));
        assert_eq!(flow.status(), status_available("beta"));
        assert_eq!(install(&flow), Ok("beta"));
    }

    // 下载途中查到了别的版本，下载失败后按旧版本重试：拒绝。
    #[test]
    fn retrying_the_old_version_after_the_offer_changed_is_refused() {
        let flow = flow();
        checked(&flow, "v1");
        let claim = hold(&flow);
        checked(&flow, "v2");
        drop(claim);
        assert!(matches!(
            flow.begin_install("v1"),
            Err(InstallRefused::NotPending)
        ));
        assert_eq!(install(&flow), Ok("v2"));
    }

    // 检查途中保留上一次的状态与对象：这时点安装，装的是同通道已查到的对象。
    #[test]
    fn install_during_a_check_uses_the_offer_already_found() {
        let flow = flow();
        checked(&flow, "v1");
        let ticket = flow.begin_check();
        assert_eq!(flow.status(), status_available("v1"));
        assert_eq!(install(&flow), Ok("v1"));
        assert_eq!(
            flow.complete_check(ticket, available("v2")),
            status_available("v2")
        );
        assert_eq!(install(&flow), Ok("v2"));
    }

    // 持有领取时检查完成：新结果照常被接受，领走的那份不变；放下后按新结果决定能否再装。
    #[test]
    fn check_completing_during_install_takes_effect_after_the_claim_is_dropped() {
        for (result, after) in [
            (available("v2"), Ok("v2")),
            (CheckResult::UpToDate, Err(InstallRefused::NotPending)),
        ] {
            let flow = flow();
            checked(&flow, "v1");
            let ticket = flow.begin_check();
            let claim = hold(&flow);
            flow.complete_check(ticket, result);
            assert_eq!(*claim.update(), "v1");
            assert!(matches!(
                flow.begin_install("v1"),
                Err(InstallRefused::Installing)
            ));
            drop(claim);
            assert_eq!(install(&flow), after);
        }
    }

    /// 表驱动交错用例的一步。检查用编号指代，编号是它在本用例里第几次 `Begin`。
    #[derive(Clone, Copy, Debug)]
    enum Step {
        Begin,
        Available(usize, &'static str),
        UpToDate(usize),
        Failed(usize),
        ChannelChanged,
        Disable,
        Claim,
        Release,
    }

    // 测试 8：若干固定的交错次序，每一步后断言“不在安装中时，Available ⇔ 能领到安装”。
    #[test]
    fn available_matches_installability_across_interleavings() {
        use Step::*;
        let cases: &[&[Step]] = &[
            &[Begin, Begin, Available(1, "b"), Available(0, "a")],
            &[Begin, Begin, Available(1, "b"), UpToDate(0)],
            &[Begin, Begin, Available(1, "b"), Failed(0)],
            &[Begin, Begin, Available(0, "a"), UpToDate(1)],
            &[Begin, Begin, Failed(0), Available(1, "b")],
            &[Begin, Available(0, "a"), Begin, Failed(1)],
            &[
                Begin,
                Available(0, "a"),
                Begin,
                ChannelChanged,
                Available(1, "b"),
            ],
            &[Begin, ChannelChanged, Begin, Failed(0), Available(1, "b")],
            &[Begin, Available(0, "a"), Claim, Begin, UpToDate(1), Release],
            &[Begin, Available(0, "a"), Claim, ChannelChanged, Release],
            &[Begin, Available(0, "a"), Claim, Release, Claim, Release],
            &[Begin, Available(0, "a"), Begin, Disable, Available(1, "b")],
            &[Begin, Begin, Disable, Available(1, "b"), UpToDate(0)],
        ];
        for (case, steps) in cases.iter().enumerate() {
            let flow = flow();
            let mut tickets = Vec::new();
            let mut claim = None;
            for (i, step) in steps.iter().enumerate() {
                match *step {
                    Begin => tickets.push(flow.begin_check()),
                    Available(t, u) => {
                        flow.complete_check(tickets[t], available(u));
                    }
                    UpToDate(t) => {
                        flow.complete_check(tickets[t], CheckResult::UpToDate);
                    }
                    Failed(t) => {
                        flow.complete_check(tickets[t], CheckResult::Failed);
                    }
                    ChannelChanged => flow.channel_changed(UpdateStatus::Unchecked),
                    Disable => {
                        flow.disable(UpdateStatus::Unchecked);
                    }
                    Claim => claim = Some(hold(&flow)),
                    Release => claim = None,
                }
                if claim.is_some() {
                    continue;
                }
                let shows_available = matches!(flow.status(), UpdateStatus::Available { .. });
                let installable = !matches!(install(&flow), Err(InstallRefused::NotPending));
                assert_eq!(
                    shows_available,
                    installable,
                    "case {case} after step {i} ({step:?}): status {:?}",
                    flow.status()
                );
            }
        }
    }
}
