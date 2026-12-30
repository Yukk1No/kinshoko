use super::*;

#[test]
fn saved_login_survives_reopen_and_log_out_removes_it() {
    let dir = tempfile::tempdir().unwrap();
    let account = PixivAccount::open(dir.path(), true);
    assert_eq!(account.state(), LoginState::LoggedOut);
    assert_eq!(account.request_epoch(), Err(SourceError::LoginRequired));

    let session = Session {
        access_token: "a".into(),
        expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(3600),
        refresh_token: "r".into(),
        account: Account {
            user_id: "11".into(),
            name: "画师".into(),
            explicit_allowed: false,
            avatar: String::new(),
        },
    };
    account.logged_in(session).unwrap();
    assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
    // 会话没过期时不联网就能拿到。
    assert_eq!(
        account
            .session_for(account.request_epoch().unwrap(), |_| panic!(
                "session already present"
            ))
            .unwrap()
            .access_token,
        "a"
    );

    let reopened = PixivAccount::open(dir.path(), true);
    assert!(matches!(reopened.state(), LoginState::LoggedIn { account } if account.name == "画师"));

    reopened.log_out().unwrap();
    assert_eq!(reopened.state(), LoginState::LoggedOut);
    assert!(!dir.path().join(FILE).exists());
}

#[test]
fn a_stale_plaintext_temporary_copy_is_removed_on_open() {
    let dir = tempfile::tempdir().unwrap();
    let tmp = tmp_path(&dir.path().join(FILE));
    fs::write(&tmp, r#"{"refreshToken":"legacy-secret"}"#).unwrap();

    let account = PixivAccount::open(dir.path(), true);
    assert_eq!(account.state(), LoginState::LoggedOut);
    assert!(!tmp.exists());
}

#[test]
fn refresh_token_is_protected_at_rest_round_trips_and_log_out_deletes_it() {
    let dir = tempfile::tempdir().unwrap();
    let account = PixivAccount::open(dir.path(), true);
    account
        .logged_in(Session {
            access_token: "access".into(),
            expires_at: std::time::SystemTime::UNIX_EPOCH,
            refresh_token: "refresh-secret".into(),
            account: Account {
                user_id: "11".into(),
                name: "画师".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        })
        .unwrap();

    let text = fs::read_to_string(dir.path().join(FILE)).unwrap();
    assert!(!text.contains("refresh-secret"));
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert!(json.get("refreshToken").is_none());
    assert!(
        json.get("protectedRefreshToken")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|protected| !protected.is_empty())
    );

    let reopened = PixivAccount::open(dir.path(), true);
    let epoch = reopened.request_epoch().unwrap();
    let mut presented = None;
    reopened
        .session_for(epoch, |token| {
            presented = Some(token.to_owned());
            Ok(Session {
                access_token: "next-access".into(),
                expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(600),
                refresh_token: "next-secret".into(),
                account: Account {
                    user_id: "11".into(),
                    name: "画师".into(),
                    explicit_allowed: false,
                    avatar: String::new(),
                },
            })
        })
        .unwrap();
    assert_eq!(presented.as_deref(), Some("refresh-secret"));
    assert!(
        !fs::read_to_string(dir.path().join(FILE))
            .unwrap()
            .contains("next-secret")
    );

    fs::write(
        tmp_path(&dir.path().join(FILE)),
        "old plaintext temporary copy",
    )
    .unwrap();
    reopened.log_out().unwrap();
    assert!(!dir.path().join(FILE).exists());
    assert!(!tmp_path(&dir.path().join(FILE)).exists());
}

#[test]
fn legacy_plaintext_login_is_encrypted_when_opened() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(
        dir.path().join(FILE),
        serde_json::to_vec(&serde_json::json!({
            "refreshToken": "legacy-secret",
            "account": {
                "userId": "11",
                "name": "画师",
                "explicitAllowed": false,
                "avatar": ""
            },
            "expired": false
        }))
        .unwrap(),
    )
    .unwrap();

    let account = PixivAccount::open(dir.path(), true);
    assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
    let text = fs::read_to_string(dir.path().join(FILE)).unwrap();
    assert!(!text.contains("legacy-secret"));
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert!(json.get("refreshToken").is_none());
    assert!(json.get("protectedRefreshToken").is_some());
}

#[test]
fn interrupted_migration_keeps_the_login_and_leaves_no_plaintext_copy() {
    let dir = tempfile::tempdir().unwrap();
    let legacy = serde_json::to_string(&serde_json::json!({
        "refreshToken": "legacy-secret",
        "account": {
            "userId": "11",
            "name": "画师",
            "explicitAllowed": false,
            "avatar": ""
        },
        "expired": false
    }))
    .unwrap();
    fs::write(dir.path().join(FILE), &legacy).unwrap();
    fail_next_replace_for_test();

    let account = PixivAccount::open(dir.path(), true);
    assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
    assert_eq!(fs::read_to_string(dir.path().join(FILE)).unwrap(), legacy);
    assert!(!dir.path().join(FILE).with_extension("json.tmp").exists());

    let epoch = account.request_epoch().unwrap();
    let mut presented = None;
    account
        .session_for(epoch, |token| {
            presented = Some(token.to_owned());
            Ok(Session {
                access_token: "next-access".into(),
                expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(600),
                refresh_token: "next-secret".into(),
                account: Account {
                    user_id: "11".into(),
                    name: "画师".into(),
                    explicit_allowed: false,
                    avatar: String::new(),
                },
            })
        })
        .unwrap();
    assert_eq!(presented.as_deref(), Some("legacy-secret"));
}

#[test]
fn protected_login_that_cannot_be_decrypted_needs_a_new_login() {
    let dir = tempfile::tempdir().unwrap();
    let protected = serde_json::to_string(&serde_json::json!({
        "format": "kinshoko.pixiv-account",
        "formatVersion": 2,
        "protectedRefreshToken": STANDARD.encode(b"not a dpapi blob"),
        "account": {
            "userId": "11",
            "name": "画师",
            "explicitAllowed": false,
            "avatar": ""
        },
        "expired": false
    }))
    .unwrap();
    fs::write(dir.path().join(FILE), &protected).unwrap();

    let account = PixivAccount::open(dir.path(), true);
    assert!(matches!(account.state(), LoginState::Expired { account } if account.name == "画师"));
    assert_eq!(account.request_epoch(), Err(SourceError::LoginExpired));
    assert_eq!(
        fs::read_to_string(dir.path().join(FILE)).unwrap(),
        protected
    );
}

#[test]
fn expired_login_does_not_touch_the_network() {
    let dir = tempfile::tempdir().unwrap();
    let saved = Saved {
        refresh_token: "r".into(),
        account: Account {
            user_id: "11".into(),
            name: "画师".into(),
            explicit_allowed: true,
            avatar: String::new(),
        },
        expired: true,
    };
    write(&dir.path().join(FILE), &saved).unwrap();
    let account = PixivAccount::open(dir.path(), true);
    assert!(matches!(account.state(), LoginState::Expired { .. }));
    assert_eq!(account.request_epoch(), Err(SourceError::LoginExpired));
}

/// 订阅开关只记在账号上：关着时拿不到请求代次，排队请求的取消标记跟着置位；关过再开，旧代次作废。
#[test]
fn the_subscription_switch_gates_requests_and_drives_the_cancel_flag() {
    let dir = tempfile::tempdir().unwrap();
    let account = PixivAccount::open(dir.path(), false);
    account
        .logged_in(Session {
            access_token: "a".into(),
            expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(3600),
            refresh_token: "r".into(),
            account: Account {
                user_id: "11".into(),
                name: "画师".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        })
        .unwrap();
    assert!(!account.enabled());
    assert!(account.off_flag().load(Ordering::SeqCst));
    assert_eq!(account.request_epoch(), Err(SourceError::Cancelled));

    account.set_enabled(true);
    assert!(account.enabled());
    assert!(!account.off_flag().load(Ordering::SeqCst));
    let first = account.request_epoch().unwrap();

    account.set_enabled(false);
    assert!(account.off_flag().load(Ordering::SeqCst));
    assert_eq!(
        account
            .session_for(first, |_| panic!("switched off"))
            .unwrap_err(),
        SourceError::Cancelled
    );
    account.set_enabled(true);
    let second = account.request_epoch().unwrap();
    assert_ne!(second, first);
    // 开着时再开一次不算改动，代次不变。
    account.set_enabled(true);
    assert_eq!(account.request_epoch(), Ok(second));
}

#[test]
fn old_oauth_refresh_rejection_does_not_touch_the_new_login() {
    fn session(id: &str, expires_at: std::time::SystemTime) -> Session {
        Session {
            access_token: id.into(),
            expires_at,
            refresh_token: id.into(),
            account: Account {
                user_id: id.into(),
                name: id.into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        }
    }
    let dir = tempfile::tempdir().unwrap();
    let account = PixivAccount::open(dir.path(), true);
    account
        .logged_in(session("11", std::time::SystemTime::UNIX_EPOCH))
        .unwrap();
    let old = account.request_epoch().unwrap();
    let previous = account.lock().session.clone().unwrap();
    assert_eq!(
        account
            .session_for(old, |_| {
                account.log_out().unwrap();
                account
                    .logged_in(session(
                        "22",
                        std::time::SystemTime::now() + std::time::Duration::from_secs(600),
                    ))
                    .unwrap();
                Err(SourceError::LoginExpired)
            })
            .unwrap_err(),
        SourceError::Cancelled
    );
    assert_eq!(
        account.reject_session(old, &previous, true),
        Err(SourceError::Cancelled)
    );
    let new = account.request_epoch().unwrap();
    let current = account
        .session_for(new, |_| panic!("the new login still has its session"))
        .unwrap();
    assert_eq!(current.access_token, "22");
    account.set_enabled(false);
    account.set_enabled(true);
    assert_eq!(
        account.reject_session(new, &current, true),
        Err(SourceError::Cancelled)
    );
    assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
}

/// 退出登录时主文件被占用也会留下待删标记；解除占用后的下次打开先删它，不恢复旧登录。
#[cfg(windows)]
#[test]
fn log_out_of_a_locked_account_leaves_a_pending_removal_marker() {
    use std::os::windows::fs::OpenOptionsExt as _;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(FILE);
    fs::write(
        &path,
        serde_json::to_vec(&serde_json::json!({
            "refreshToken": "legacy-secret",
            "account": {
                "userId": "11",
                "name": "画师",
                "explicitAllowed": false,
                "avatar": ""
            },
            "expired": false
        }))
        .unwrap(),
    )
    .unwrap();
    let account = PixivAccount::open(dir.path(), true);
    assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
    let hold = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&path)
        .unwrap();

    assert!(account.log_out().is_err());
    assert_eq!(account.state(), LoginState::LoggedOut);
    let marker = dir.path().join("pixiv-account.json.remove");
    assert!(path.exists());
    assert!(marker.exists());

    drop(account);
    drop(hold);
    let reopened = PixivAccount::open_with_report(dir.path(), true);
    assert_eq!(reopened.account.state(), LoginState::LoggedOut);
    assert!(reopened.pending_removal_error.is_none());
    assert!(!path.exists());
    assert!(!marker.exists());
}

/// 卸载时主文件被占用会留下待删标记：解除占用前不能拿这份凭据恢复登录，解除占用后先删再打开。
#[cfg(windows)]
#[test]
fn pending_uninstall_removal_is_retried_before_the_saved_login_is_used() {
    use std::os::windows::fs::OpenOptionsExt as _;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(FILE);
    fs::write(
        &path,
        serde_json::to_vec(&serde_json::json!({
            "refreshToken": "legacy-secret",
            "account": {
                "userId": "11",
                "name": "画师",
                "explicitAllowed": false,
                "avatar": ""
            },
            "expired": false
        }))
        .unwrap(),
    )
    .unwrap();
    let marker = dir.path().join("pixiv-account.json.remove");
    fs::write(&marker, b"").unwrap();
    let hold = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&path)
        .unwrap();

    let opened = PixivAccount::open_with_report(dir.path(), true);
    assert_eq!(opened.account.state(), LoginState::LoggedOut);
    assert!(opened.pending_removal_error.is_some());
    assert!(path.exists());
    assert!(marker.exists());

    drop(opened);
    drop(hold);
    let reopened = PixivAccount::open_with_report(dir.path(), true);
    assert_eq!(reopened.account.state(), LoginState::LoggedOut);
    assert!(reopened.pending_removal_error.is_none());
    assert!(!path.exists(), "the pending uninstall removal is retried");
    assert!(!marker.exists(), "the consumed retry marker is removed");
}

/// 待删标记还没消费完时用户重新登录：新凭据写成功后，标记不能再在下次启动删掉它。
#[cfg(windows)]
#[test]
fn logging_in_again_clears_a_pending_removal_marker() {
    use std::os::windows::fs::OpenOptionsExt as _;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(FILE);
    fs::write(
        &path,
        serde_json::to_vec(&serde_json::json!({
            "refreshToken": "legacy-secret",
            "account": {
                "userId": "11",
                "name": "画师",
                "explicitAllowed": false,
                "avatar": ""
            },
            "expired": false
        }))
        .unwrap(),
    )
    .unwrap();
    let marker = dir.path().join("pixiv-account.json.remove");
    fs::write(&marker, b"").unwrap();
    let hold = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    let opened = PixivAccount::open_with_report(dir.path(), true);
    assert_eq!(opened.account.state(), LoginState::LoggedOut);
    assert!(opened.pending_removal_error.is_some());

    drop(hold);
    opened
        .account
        .logged_in(Session {
            access_token: "new-access".into(),
            expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(600),
            refresh_token: "new-secret".into(),
            account: Account {
                user_id: "11".into(),
                name: "画师".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        })
        .unwrap();
    assert!(
        !marker.exists(),
        "the new login supersedes the removal marker"
    );
    drop(opened);

    let reopened = PixivAccount::open_with_report(dir.path(), true);
    assert!(matches!(
        reopened.account.state(),
        LoginState::LoggedIn { .. }
    ));
    assert!(reopened.pending_removal_error.is_none());
    assert!(path.exists());
}

#[test]
fn cached_session_is_shared_only_while_the_epoch_is_active() {
    let dir = tempfile::tempdir().unwrap();
    let account = PixivAccount::for_image_test(dir.path());
    let epoch = account.request_epoch().unwrap();
    let session = account
        .session_for(epoch, |_| {
            Ok(Session {
                access_token: String::new(),
                refresh_token: String::new(),
                expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(600),
                account: account.lock().saved.as_ref().unwrap().account.clone(),
            })
        })
        .unwrap();
    let cached = account.session_for(epoch, |_| unreachable!()).unwrap();
    assert!(Arc::ptr_eq(&session, &cached));
    account.log_out().unwrap();
    assert!(matches!(
        account.session_for(epoch, |_| unreachable!()),
        Err(SourceError::Cancelled)
    ));
}

#[test]
fn delayed_rejection_cannot_expire_a_reissued_session() {
    let dir = tempfile::tempdir().unwrap();
    let account = PixivAccount::for_image_test(dir.path());
    let epoch = account.request_epoch().unwrap();
    let issue = |_: &str| {
        Ok(Session {
            access_token: "same".into(),
            refresh_token: "r".into(),
            expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(600),
            account: account.lock().saved.as_ref().unwrap().account.clone(),
        })
    };
    let old = account.session_for(epoch, issue).unwrap();
    account.reject_session(epoch, &old, false).unwrap();
    let new = account.session_for(epoch, issue).unwrap();
    assert!(!Arc::ptr_eq(&old, &new));
    account.reject_session(epoch, &old, true).unwrap();
    let cached = account.session_for(epoch, |_| unreachable!()).unwrap();
    assert!(Arc::ptr_eq(&cached, &new));
}
