use std::path::Path;

#[path = "../build_support/command_registration.rs"]
mod command_registration;

fn check_fixture(source: &str, registered: &[&str]) {
    let file = syn::parse_file(source).unwrap();
    let mut remaining = registered.iter().map(|&name| (name, 1)).collect();
    command_registration::check_command_items(
        Path::new("src/library.rs"),
        &file.items,
        &mut remaining,
    );
}

#[test]
#[should_panic(expected = "`probe`: use the function name as the IPC name")]
fn rejects_rename_on_a_registered_command() {
    check_fixture(
        r#"#[tauri::command(rename = "other")] fn probe() {}"#,
        &["probe"],
    );
}

#[test]
#[should_panic(expected = "`probe` is missing from command_registry.rs")]
fn rejects_an_unregistered_command() {
    check_fixture("#[tauri::command] fn probe() {}", &[]);
}

#[test]
fn accepts_a_registered_command_with_other_options() {
    check_fixture(
        r#"
        #[tauri::command(rename_all = "snake_case")]
        async fn probe() -> Result<(), CommandError> { Ok(()) }
        "#,
        &["probe"],
    );
}

#[test]
fn every_registered_command_has_one_definition() {
    command_registration::check_registered_commands(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
    );
}
