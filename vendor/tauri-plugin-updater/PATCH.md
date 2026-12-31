# Windows installer staging

The workspace patches crates.io package [tauri-plugin-updater 2.13.1](https://static.crates.io/crates/tauri-plugin-updater/tauri-plugin-updater-2.13.1.crate)
(SHA-256 `3cb0b2ea3e85ca287990d3859a29cc5cb18024240fd78f62e027fb7963670f18`).
The initial import includes the published manifest, build inputs, source, README and licenses.

Only the Windows implementation in `src/updater.rs` differs. The installer owns a
`TempDir` through extraction and launch. Returning an error drops the file guard
and directory. A successful ShellExecuteW keeps the directory before process exit.
This preserves the private staging location and avoids scanning unrelated temporary files.

When upstream provides equivalent cleanup, remove the workspace patch and this
directory, refresh the lockfile and verify two failed launches followed by a successful
handoff on Windows.
