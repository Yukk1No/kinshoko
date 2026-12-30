"""Physical lines, separate test-only suffixes and test files, no generated code."""
from pathlib import Path

core = "crates/kinshoko-core/src/"
palette = core + "library/palette/"
files = {
    **{palette + name + ".rs": () for name in ("mod","extract","oklab","codec","query","grouped","spread")},
    **{core + name + ".rs": () for name in ("fidelity/render/sample","palette_cache","palette_table",
        "session/palettes","session/palette_task","session/colors","workspace/browse/colors")},
    core + "workspace/types.rs": ((48,80),(99,107),(199,202),(205,233)),
    core + "workspace/image_access.rs": ((3,12),(14,39)),
    "src-tauri/src/library/colors.rs": (),
    "src/ipc/colors.ts": (),
    "src/state/colors.ts": (),
    "src/colors/PaletteNotice.tsx": (),
    "src/colors/useColorSearch.ts": (),
    "src/colors/useColorCounts.ts": (),
    "src/workspace/useWorkspaceColors.ts": ((4,4),(14,16),(30,30),(42,42),(80,111)),
    "src/library/imagePalette.ts": (),
    "src/library/usePalette.ts": (),
}
tests = [
    *sorted(Path(palette).glob("*tests.rs")),
    Path(core+"palette_cache/tests.rs"),
    Path(core+"fidelity/render/sample_tests.rs"),
    *sorted(Path("crates/kinshoko-core/tests").glob("palette*.rs")),
    Path("src-tauri/src/library/colors/tests.rs"),
    *map(Path,["src/App.colors.test.tsx","src/ipc/colors.test.ts","src/library/imagePalette.test.ts"]),
]
production = test = 0
for name, ranges in files.items():
    lines = Path(name).read_text().splitlines()
    if ranges:
        lines = [line for first,last in ranges for line in lines[first-1:last]]
    cut = lines.index("#[cfg(test)]") if "#[cfg(test)]" in lines else len(lines)
    production += cut
    test += len(lines)-cut
    print(name, cut, len(lines)-cut)
for path in tests:
    size = len(path.read_text().splitlines())
    print(path, 0, size)
    test += size
print("total",production,test)
