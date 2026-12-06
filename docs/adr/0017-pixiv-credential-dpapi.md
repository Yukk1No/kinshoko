# pixiv refresh token 用当前用户的 Windows DPAPI 加密，仍放在 data 目录

pixiv 登录后得到的 refresh token 长期有效，原先与账号名称、头像地址一起明文放在 `data\subscriptions\pixiv-account.json`。候选做法是 Windows 凭据管理器或 Windows DPAPI（`CryptProtectData`）。决定：refresh token 用当前用户范围的 DPAPI 加密，并加入这台电脑的 MachineGuid 作为额外熵后继续放在这个文件里；账号名称和头像地址不是凭据，仍是明文。

这样凭据仍遵守 [ADR 0009](0009-portable-data-root.md) 的便携式数据根目录，卸载与退出登录只要删掉数据目录里的这个文件就能删干净；文件被复制到别的电脑、或换一个 Windows 用户后解不开，按登录失效要求重新登录。迁移旧文件时先加密并写入临时文件，再原子替换；写不进去时保留原文件和登录状态，下次启动重试，临时文件任何时候都不含明文。

## Considered Options

- **Windows 凭据管理器**：设置备份或手工复制 `data` 时不会带走凭据；但凭据离开了便携式数据根目录，卸载程序还要额外删除系统里的条目，失败或换一台机器重装时更容易留下孤儿凭据。对本应用来说，凭据本来就是这台机器、这个 Windows 用户专用，DPAPI 的绑定已经足够。
- **继续明文保存**：备份、同步或误传 `data` 目录时直接泄露可长期使用的 refresh token，不能接受。
- **整个 JSON 都加密**：账号名称和头像地址不是凭据，界面排障时还需要能确认文件归属；只加密 refresh token 足够。

## Consequences

- 程序设置备份不包含 `pixiv-account.json`，内容备份也不含订阅凭据。画师手工复制整个 `data` 目录会带走密文，但它只能由原来那台机器上的同一个 Windows 用户解开。
- 更新安装不能把画师登出：卸载器在更新模式（`$UpdateMode`）保留凭据；真正卸载时即使画师选择保留其他数据，也删除 `pixiv-account.json` 与登录窗口的 WebView2 数据。
- 迁移或重写因磁盘错误失败时，旧明文原文件可能仍然存在；这不是额外副本。无法在“加密写入失败”的同时既删除原文又保住登录状态，下次成功写入后才完成迁移。
