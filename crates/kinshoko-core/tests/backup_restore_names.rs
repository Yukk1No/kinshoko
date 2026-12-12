#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;

use backup_device::{at, target};
use kinshoko_core::backup::{
    BackupSource, BackupSources, RestoreRequest, ScopeSelection, compute_scope,
};
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::{Library, RegisteredLibrary, interface_lang};
use restore_support::fresh_catalog;

const CHILD: &str = "KINSHOKO_BACKUP_NAMES_CHILD";

/// 这里的用例要改写全进程唯一的界面语言，各自放进独立子进程里跑，
/// 同一测试进程里的其他用例读到的仍是默认语言。
fn in_own_process(test: &str, body: fn()) {
    if std::env::var_os(CHILD).is_some() {
        return body();
    }
    let module = module_path!().split_once("::").unwrap().1;
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([&format!("{module}::{test}"), "--exact", "--nocapture"])
        .env(CHILD, "1")
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        output.status.success() && stdout.contains("1 passed"),
        "isolated {test}: {}\n{stdout}\n{stderr}",
        output.status,
    );
    eprint!("{stderr}");
}

fn restored_names(name: &str, lang: &str) -> Vec<String> {
    interface_lang::set(lang).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join(name), name).unwrap();
    let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
    let registry = vec![RegisteredLibrary {
        id: library.info().id.clone(),
        name: library.info().name.clone(),
        root: library.info().root.clone(),
    }];
    let scope = compute_scope(&registry, &[], &ScopeSelection::All);
    let target = target(dir.path());
    let backup = target
        .run(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &groups,
            },
            at(0, 3),
            &mut |_| {},
        )
        .unwrap();
    assert!(backup.complete, "{:?}", backup.problems);
    (0..3).map(|attempt| {
        let report = BackupSource::Folder(target.clone()).restore(RestoreRequest::new(&backup.snapshot_id, &dir.path().join("restored"), &groups, at(1, 1), &fresh_catalog())).unwrap();
        assert!(report.check.passed(), "{:?}", report.check);
        let info = &report.libraries[0].library;
        assert_eq!(Library::open(&info.root).unwrap().info().name, info.name);
        let folder = info.root.file_name().unwrap().to_str().unwrap().to_owned();
        eprintln!("{lang} attempt={attempt}: bytes={} utf16={} prefix={} round_trip=passed reopen=passed", folder.len(), folder.encode_utf16().count(), folder.chars().take(6).collect::<String>());
        folder
    }).collect()
}

fn segment_units(name: &str) -> usize {
    #[cfg(windows)]
    {
        name.encode_utf16().count()
    }
    #[cfg(not(windows))]
    {
        name.len()
    }
}

#[test]
fn collision_restores_preserve_library_prefix_and_complete_suffix() {
    in_own_process(
        "collision_restores_preserve_library_prefix_and_complete_suffix",
        check_collision_restores,
    );
}

fn check_collision_restores() {
    let name = format!("START-{}-END", "a".repeat(240));
    for lang in [interface_lang::ZH_CN, interface_lang::EN] {
        for (i, folder) in restored_names(&name, lang).iter().enumerate() {
            // 同名时序号放进括号里。
            let suffix = match (lang == interface_lang::EN, i) {
                (true, 0) => " (restored)".to_string(),
                (true, i) => format!(" (restored {})", i + 1),
                (false, 0) => "\u{ff08}\u{6062}\u{590d}\u{ff09}".to_string(),
                (false, i) => format!("\u{ff08}\u{6062}\u{590d} {}\u{ff09}", i + 1),
            };
            assert!(folder.starts_with("START-"), "lost prefix: {folder}");
            assert!(folder.ends_with(&suffix), "lost suffix: {folder}");
            assert!(segment_units(folder) <= 255);
        }
    }
}

#[cfg(windows)]
#[test]
fn windows_cjk_restore_keeps_names_that_fit_utf16() {
    in_own_process(
        "windows_cjk_restore_keeps_names_that_fit_utf16",
        check_windows_cjk_restore,
    );
}

#[cfg(windows)]
fn check_windows_cjk_restore() {
    let name = "\u{5e93}".repeat(200);
    for lang in [interface_lang::ZH_CN, interface_lang::EN] {
        for (i, folder) in restored_names(&name, lang).iter().enumerate() {
            let suffix = match (lang == interface_lang::EN, i) {
                (true, 0) => " (restored)".to_string(),
                (true, i) => format!(" (restored {})", i + 1),
                (false, 0) => "\u{ff08}\u{6062}\u{590d}\u{ff09}".to_string(),
                (false, i) => format!("\u{ff08}\u{6062}\u{590d} {}\u{ff09}", i + 1),
            };
            let expected = format!("{name}{suffix}");
            assert_eq!(
                folder, &expected,
                "a fitting UTF-16 name must not be shortened"
            );
            assert!(segment_units(folder) <= 255);
        }
    }
}

#[test]
fn long_library_names_restore_with_bounded_folder_names() {
    in_own_process(
        "long_library_names_restore_with_bounded_folder_names",
        check_long_library_names,
    );
}

fn check_long_library_names() {
    for lang in [interface_lang::ZH_CN, interface_lang::EN] {
        interface_lang::set(lang).unwrap();
        for (case, name) in [
            ("ascii250", "a".repeat(250)),
            ("cjk249", "\u{5e93}".repeat(83)),
        ] {
            let dir = tempfile::tempdir().unwrap();
            eprintln!(
                "CASE {lang}/{case}: bytes={} utf16={}",
                name.len(),
                name.encode_utf16().count()
            );
            let library = Library::create(&dir.path().join(&name), &name).unwrap();
            eprintln!("CREATE OK");
            let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
            let registry = vec![RegisteredLibrary {
                id: library.info().id.clone(),
                name: library.info().name.clone(),
                root: library.info().root.clone(),
            }];
            let scope = compute_scope(&registry, &[], &ScopeSelection::All);
            let target = target(dir.path());
            let backup = target
                .run(
                    &scope,
                    &BackupSources {
                        libraries: &registry,
                        groups: &groups,
                    },
                    at(0, 3),
                    &mut |_| {},
                )
                .unwrap();
            assert!(backup.complete, "{:?}", backup.problems);
            eprintln!("BACKUP OK");
            for attempt in 0..3 {
                let report = BackupSource::Folder(target.clone())
                    .restore(RestoreRequest::new(
                        &backup.snapshot_id,
                        &dir.path().join("restored"),
                        &groups,
                        at(1, 1),
                        &fresh_catalog(),
                    ))
                    .expect("a valid library name must remain restorable");
                assert!(report.check.passed(), "{:?}", report.check);
                let folder = report.libraries[0]
                    .library
                    .root
                    .file_name()
                    .unwrap()
                    .to_str()
                    .unwrap()
                    .to_owned();
                Library::open(&report.libraries[0].library.root).unwrap();
                assert!(segment_units(&folder) <= 255, "{folder}");
                // 重名时序号放进括号里，图库名与文件夹同号。
                let display_name = match (lang == interface_lang::EN, attempt) {
                    (true, 0) => format!("{name} (restored)"),
                    (true, n) => format!("{name} (restored {})", n + 1),
                    (false, 0) => format!("{name}\u{ff08}\u{6062}\u{590d}\u{ff09}"),
                    (false, n) => format!("{name}\u{ff08}\u{6062}\u{590d} {}\u{ff09}", n + 1),
                };
                assert_eq!(report.libraries[0].library.name, display_name);
                eprintln!(
                    "RESTORE OK attempt={attempt}: folder_bytes={} folder_utf16={} round_trip=passed reopen=passed",
                    folder.len(),
                    folder.encode_utf16().count()
                );
            }
        }
    }
}
