# V1.4 本地视觉检索实验

独立 Cargo workspace，不连接资料库，不下载模型，不启动桌面应用。完整口径和接入方案见[技术规格](../../docs/v1.4/visual-search-and-source-match-spec.md)。从仓库根目录进入此目录。实验机使用 rustc 1.101.0，以下命令也可用 `cargo +stable` 显式选工具链。

```sh
cd prototypes/v14-visual-search-bench
cargo test --locked --release
cargo build --locked --release
cargo run --locked --release
cargo run --locked --release -- --scale
cargo run --locked --release -- --scale --single
cargo run --locked --release -- --screens
python3 storage.py
```

- 默认运行生成 512 张母图，输出指纹和网格提取耗时、按变换的检索表现、20 万条融合扫描耗时。每组 100 次，数量也就是百分比。`returned` 含错误首选，`absent` 只看 returned。B 有 5 次预热。
- `--scale` 建立 5 万、20 万行的倒排表。2,048 张独立生成，其余为干扰点重采样。仅图库预生成并行。可在其后加 `--single` 关闭未命中重试。建议预留 2 GiB 内存，计时期间避免并行编译。
- `--screens` 直接读取 `docs/pr-assets/*/*.jpg` 做界面近重复压力测试。使用 56 张文件时每个变换分母是 56，按源文件身份判断。不会写回图片。
- Python 3.9+ 标准库脚本独立估算 SQLite 页数，使用内存数据库和定长占位载荷，不影响 Rust 运行时。按顺序执行，避免与延迟测量争用资源。
- `src/palette.rs` 通过相对路径复用基线的色卡算法、编解码、OKLab 与测试，使用最小同形类型和色彩转换函数，未引入 Tauri 或整个 core。复现需要这份仓库的完整目录。只读这些文件。外部文件路径与种子都不作为程序输入。
- `results.txt` 为本次记录。CPU 负载、Rust 版本、浮点运算与资产集合变化都可能影响结果。报告按实测分开列出载荷、索引和 SQLite 文件预算。

Windows 交叉验证需要 GNU 版 Windows Rust 标准库和 MinGW-w64。可在 Linux 执行下列命令检查导入表。基线空程序可在临时目录用同版本 rustc、相同目标和 `-C opt-level=3 -C strip=symbols` 编译 `fn main() {}`。

```sh
rustup target add x86_64-pc-windows-gnu
cargo build --locked --release --target x86_64-pc-windows-gnu
objdump -p target/x86_64-pc-windows-gnu/release/visual-bench.exe
cargo metadata --locked --format-version 1
```
