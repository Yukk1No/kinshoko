use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use syn::ext::IdentExt;
use syn::visit::{self, Visit};

#[macro_use]
#[path = "src/command_registry.rs"]
mod command_registry;

#[path = "build_support/command_errors.rs"]
#[cfg_attr(
    test,
    allow(dead_code, reason = "check_domain runs in command_error_guard")
)]
mod command_errors;

macro_rules! command_name {
    ($name:ident) => { stringify!($name) };
    ($module:ident :: $($rest:ident)::+) => { command_name!($($rest)::+) };
}

macro_rules! command_names {
    ($($(#[$attr:meta])* $($path:ident)::+),* $(,)?) => {
        &[$(command_name!($($path)::+)),*]
    };
}

const APP_COMMANDS: &[&str] = command_registry!(app, command_names);
const LIBRARY_COMMANDS: &[&str] = command_registry!(library, command_names);
const DESKTOP_COMMANDS: &[&str] = command_registry!(desktop, command_names);

fn collect_blocking_aliases(tree: &syn::UseTree, aliases: &mut Vec<syn::Ident>) {
    match tree {
        syn::UseTree::Path(path) => collect_blocking_aliases(&path.tree, aliases),
        syn::UseTree::Group(group) => {
            for tree in &group.items {
                collect_blocking_aliases(tree, aliases);
            }
        }
        syn::UseTree::Rename(rename) if rename.ident.unraw() == "spawn_blocking" => {
            aliases.push(rename.rename.unraw());
        }
        _ => {}
    }
}

struct BlockingCall<'a> {
    module_aliases: &'a [syn::Ident],
    block_aliases: Vec<syn::Ident>,
    found: Option<syn::Ident>,
}

impl BlockingCall<'_> {
    fn dispatch_name<'a>(&self, path: &'a syn::Path) -> Option<&'a syn::Ident> {
        let ident = &path.segments.last()?.ident;
        let name = ident.unraw();
        let matches_alias = match path.segments.len() {
            1 if path.leading_colon.is_none() => {
                self.block_aliases.contains(&name) || self.module_aliases.contains(&name)
            }
            2 if path.segments[0].ident == "self" => self.module_aliases.contains(&name),
            _ => false,
        };
        (name == "spawn_blocking" || matches_alias).then_some(ident)
    }
}

impl<'ast> Visit<'ast> for BlockingCall<'_> {
    fn visit_block(&mut self, block: &'ast syn::Block) {
        // A use item is visible from anywhere in its block.
        let outer_alias_count = self.block_aliases.len();
        for statement in &block.stmts {
            if let syn::Stmt::Item(syn::Item::Use(import)) = statement {
                collect_blocking_aliases(&import.tree, &mut self.block_aliases);
            }
        }
        visit::visit_block(self, block);
        self.block_aliases.truncate(outer_alias_count);
    }

    // Any path expression counts, so a dispatcher stored or passed as a value is caught too.
    fn visit_expr_path(&mut self, expr: &'ast syn::ExprPath) {
        if self.found.is_none()
            && let Some(ident) = self.dispatch_name(&expr.path)
        {
            self.found = Some(ident.clone());
        }
        visit::visit_expr_path(self, expr);
    }

    fn visit_expr_method_call(&mut self, call: &'ast syn::ExprMethodCall) {
        if self.found.is_none() && call.method.unraw() == "spawn_blocking" {
            self.found = Some(call.method.clone());
        }
        visit::visit_expr_method_call(self, call);
    }
}

// A command omitted from the registry would otherwise be absent from both generated lists.
fn check_command_definitions(dir: &Path, remaining: &mut BTreeMap<&str, usize>) {
    for entry in fs::read_dir(dir).expect("read Rust source directory") {
        let path = entry.expect("read Rust source entry").path();
        if path.is_dir() {
            check_command_definitions(&path, remaining);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let source = fs::read_to_string(&path).expect("read Rust source");
            let file = syn::parse_file(&source)
                .unwrap_or_else(|error| panic!("{}: {error}", path.display()));
            check_command_items(&path, &file.items, remaining);
        }
    }
}

fn check_command_items(path: &Path, items: &[syn::Item], remaining: &mut BTreeMap<&str, usize>) {
    let mut module_aliases = Vec::new();
    for item in items {
        if let syn::Item::Use(import) = item {
            collect_blocking_aliases(&import.tree, &mut module_aliases);
        }
    }
    for item in items {
        match item {
            syn::Item::Mod(module) => {
                if let Some((_, items)) = &module.content {
                    check_command_items(path, items, remaining);
                }
            }
            syn::Item::Fn(function) => {
                let command = function.attrs.iter().find(|attr| {
                    attr.path().segments.len() == 2
                        && attr.path().segments[0].ident == "tauri"
                        && attr.path().segments[1].ident == "command"
                });
                if let Some(command) = command {
                    let name = function.sig.ident.to_string();
                    command_errors::check(function)
                        .unwrap_or_else(|error| panic!("{}: `{name}`: {error}", path.display()));
                    let mut blocking_call = BlockingCall {
                        module_aliases: &module_aliases,
                        block_aliases: Vec::new(),
                        found: None,
                    };
                    blocking_call.visit_block(&function.block);
                    if let Some(call) = blocking_call.found {
                        panic!(
                            "{}: `{name}`: use the shared blocking dispatcher instead of `{call}`",
                            path.display()
                        );
                    }
                    if let syn::Meta::List(_) = &command.meta {
                        command
                            .parse_nested_meta(|option| {
                                if option.path.is_ident("rename") {
                                    return Err(
                                        option.error("use the function name as the IPC name")
                                    );
                                }
                                if option.input.peek(syn::Token![=]) {
                                    option.value()?.parse::<syn::Expr>()?;
                                }
                                Ok(())
                            })
                            .unwrap_or_else(|error| {
                                panic!("{}: `{name}`: {error}", path.display())
                            });
                    }
                    let count = remaining.get_mut(name.as_str()).filter(|count| **count > 0);
                    let count = count.unwrap_or_else(|| {
                        panic!(
                            "{}: `{name}` is missing from command_registry.rs",
                            path.display()
                        )
                    });
                    *count -= 1;
                }
            }
            _ => {}
        }
    }
}

fn check_registered_commands(src: &Path) {
    let mut remaining = BTreeMap::new();
    for &name in [APP_COMMANDS, LIBRARY_COMMANDS, DESKTOP_COMMANDS]
        .into_iter()
        .flatten()
    {
        *remaining.entry(name).or_default() += 1;
    }
    check_command_definitions(src, &mut remaining);
    for (name, count) in remaining {
        assert_eq!(
            count, 0,
            "`{name}` has no matching #[tauri::command] definition"
        );
    }
}

#[cfg(not(test))]
fn main() {
    println!("cargo:rerun-if-changed=src");
    check_registered_commands(Path::new("src"));

    // 不用 tauri-build 的应用清单：它只嵌进可执行文件，而测试二进制用到 Tauri 的托盘与对话框代码，
    // 没有 Common Controls 6 就加载不了（STATUS_ENTRYPOINT_NOT_FOUND）。改由链接器给每个产物嵌同样的清单。
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    }
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest())
            .plugin(
                // 资料库命令放在应用内联插件里，权限由这里生成（capabilities 中的 `library:default`）。
                "library",
                tauri_build::InlinedPlugin::new()
                    .commands(LIBRARY_COMMANDS)
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            )
            .plugin(
                // 截图与钉图（#62）：主窗口、框选窗口与钉图菜单窗口都用 `desktop:default`。
                "desktop",
                tauri_build::InlinedPlugin::new()
                    .commands(DESKTOP_COMMANDS)
                    .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
            ),
    )
    .expect("tauri-build 失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check_fixture(source: &str, registered: &[&str]) {
        let file = syn::parse_file(source).unwrap();
        let mut remaining = registered.iter().map(|&name| (name, 1)).collect();
        check_command_items(Path::new("src/library.rs"), &file.items, &mut remaining);
    }

    #[test]
    #[should_panic(expected = "use the shared blocking dispatcher")]
    fn rejects_direct_blocking_in_a_command_in_a_protocol_file() {
        check_fixture(
            r#"
            #[tauri::command]
            async fn probe() {
                tauri::async_runtime::spawn_blocking(|| {}).await;
            }
            "#,
            &["probe"],
        );
    }

    #[test]
    #[should_panic(expected = "use the shared blocking dispatcher instead of `dispatch`")]
    fn rejects_a_grouped_import_alias_in_an_inline_module() {
        check_fixture(
            r#"
            mod commands {
                use tauri::async_runtime::{self, spawn_blocking as dispatch};

                #[tauri::command]
                async fn probe() { self::dispatch(|| {}).await; }
            }
            "#,
            &["probe"],
        );
    }

    #[test]
    #[should_panic(expected = "use the shared blocking dispatcher instead of `dispatch`")]
    fn rejects_an_import_alias_inside_a_command() {
        check_fixture(
            r#"
            #[tauri::command]
            async fn probe() {
                async {
                    use tauri::async_runtime::spawn_blocking as dispatch;
                    (dispatch)(|| {}).await;
                }.await;
            }
            "#,
            &["probe"],
        );
    }

    #[test]
    #[should_panic(expected = "use the shared blocking dispatcher instead of `spawn_blocking`")]
    fn rejects_blocking_dispatch_passed_as_a_value() {
        check_fixture(
            r#"
            #[tauri::command]
            async fn probe() {
                let dispatch = tauri::async_runtime::spawn_blocking;
                dispatch(|| {}).await;
            }
            "#,
            &["probe"],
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
    fn accepts_protocol_background_dispatch_and_shared_command_dispatch() {
        check_fixture(
            r#"
            use tauri::async_runtime::spawn_blocking as dispatch;

            fn protocol_callback() { dispatch(|| {}); }

            #[tauri::command(rename_all = "snake_case")]
            async fn probe() -> Result<(), CommandError> {
                crate::blocking::blocking(|| Ok(())).await
            }
            "#,
            &["probe"],
        );
    }

    #[test]
    fn accepts_registered_commands_and_existing_protocol_work() {
        check_registered_commands(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"));
    }
}
