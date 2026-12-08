//! 截图收藏「换位置」（#149 §2.3）：同库换文件夹、跨库的独占移动、各种冲突与崩溃恢复。
//! 经 `kinshoko_core` 的对外接口，用临时目录里的真文件与两套 SQLite。

#[path = "capture_move/support.rs"]
mod support;

#[path = "capture_move/local.rs"]
mod local;

#[path = "capture_move/cross.rs"]
mod cross;

#[path = "capture_move/conflicts.rs"]
mod conflicts;

#[path = "capture_move/crash.rs"]
mod crash;

#[path = "capture_move/concurrency.rs"]
mod concurrency;

#[path = "capture_move/published.rs"]
mod published;

#[path = "support/eagle.rs"]
#[allow(dead_code)]
mod eagle_fixture;

#[path = "capture_move/eagle.rs"]
mod eagle;
