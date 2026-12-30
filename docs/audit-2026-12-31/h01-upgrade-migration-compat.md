# H01 老用户升级与历史数据兼容性

基线为 `origin/main` 的 `f088d0fc5fd9ca96c9d828d56f672f4d61aceeca`。`package.json:5` 仍写 1.3.1，本文以提交号标识待审版本，不将其标为已发布的 v1.3.2。行号均对应基线，另标版本的路径除外。

**优先处理 01 和 03。** 01 会在正常旧库和恢复副本中静默删掉标签关联，备份核对仍会通过。03 会让设置回滚在每次启动时失败。P1 表示原始数据丢失、启动或整库操作受阻、查询不终止，P2 表示局部功能失效或原始数据仍有可恢复副本。

在 Linux 上用 Rust 1.100.1 分别编译五个正式标签的 `kinshoko-core`，以各自的 `crates/kinshoko-core/tests/application_settings_backup.rs` 中 `tagged` 和 `crates/kinshoko-core/tests/support/backup_device.rs` 生成样本。在隔离副本上调用 `DeviceLibraries::upgrade_and_register`、`ApplicationSettingsBackup::restore_checked`、`BackupSource::restore`。v1.0.0、v1.1.0、v1.2.0、v1.3.0、v1.3.1 的 `user_version` 依次为 21、24、24、32、32。未注入异常的五组库、偏好包和目录备份均正常，两个 1.3 版本另验了单文件备份。盘符变化用目录改名模拟，未运行 Windows 安装器。下列 SQL 只用于关闭应用后的**一次性样本副本**，默认操作 `library.sqlite`。修复片段在仓库外另编译验证，PR 只含本文。01、02 由旧版正常写入的数据触发。其余各项在标题下列出额外前提，不能据此推断正常升级时的发生率。

## 01 · P1 · 普通 Pixiv 标签因一个热度别名被整批删除

**正常 v1.2.0 样本，不用 SQL 改库。** 按 `crates/kinshoko-core/tests/portable_tags.rs:106–168` 的导出流程，给“白”添加别名 `白500users入り`，将参考组包导入另一没有同名标签的目标库。随后在该库用 `Library::import_from_subscription` 收一张不同的 PNG，`source="pixiv"`、`work_id="42"`，标签为 `白`、`5000users入り`、`Q版练习`。对最后一项用 `set_source_name_lang` 指定 `zh-CN`，供 02 复用。升级前另做目录备份。v1.2.0 的 `crates/kinshoko-core/src/library/tag_definitions.rs:181–192` 把包内别名写进库，`crates/kinshoko-core/src/library/tags/names.rs:139–149` 复用已有名称。

```sql
SELECT a.name, count(f.image_id)
FROM tag_alias a LEFT JOIN tag_fact f
  ON f.tag_id=a.tag_id AND f.source='pixiv:42'
WHERE a.name='白500users入り' GROUP BY a.name;
```

旧库查询结果为 1，直接升级和从旧备份恢复均为 0。标签身份和另一张图的 `package:…` 来源仍在，丢失的是新图上“白”的 Pixiv 来源事实。恢复报告 `check.passed() == true`，核对了 7 个原件、54 项整理信息、1 个参考组。`crates/kinshoko-core/src/library/backup/curation.rs:54–69` 先验证旧摘要，再以私有副本迁移后的结果作新基准，所以同一误删也进入了预期值。

**定位与修复。** `crates/kinshoko-core/src/library/store.rs:75–76` 的第 30 步调用 `crates/kinshoko-core/src/library/subscription_import/upgrade.rs:94–118`。任一叫法命中就按整个 `tag_id` 删除全部 `pixiv:%`。在第 101–103 行保留名称、别名与来源名称的区别，替换查询尾部的三行，保留原有字符串闭合符。

```sql
         SELECT tag_id, name, 0 FROM used JOIN tag_source_name USING (tag_id)
         UNION SELECT tag_id, name, 1 FROM used JOIN tag_name USING (tag_id)
         UNION SELECT tag_id, name, 1 FROM used JOIN tag_alias USING (tag_id)
```

保留第 105 行的 `marks`，替换第 106–111 行。对有普通名称或普通别名的混合身份，旧事实无法逐图证明命中了哪个叫法，保留关联。只有来源名称和热度别名的旧样本仍按 `crates/kinshoko-core/tests/pixiv_tags.rs:354–406` 清理，此分支无法区分来源原文和被复用的别名。

```rust
    let mut content = std::collections::HashSet::new();
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if super::is_popularity_mark(&row.get::<_, String>(1)?) {
            marks.insert(id);
        } else if row.get::<_, bool>(2)? {
            content.insert(id);
        }
    }
    marks.retain(|id| !content.contains(id));
```

隔离试改后，直接升级与恢复均保留“白”的 1 条关联，独立的 `5000users入り` 仍为 0。已经走完第 30 步的库不会重跑，找回历史关联要与 `library.before-upgrade-*.sqlite` 或原备份逐图核对，不能从别名推算。

## 02 · P2 · 手工指定的混排来源语言被重判为未注明

沿用 01 的旧库。`SELECT lang FROM tag_source_name WHERE name='Q版练习' AND source='pixiv';` 在 v1.2.0 返回 `zh-CN`，两条升级路径均返回 `und`。该值是手工选择，旧版 `crates/kinshoko-core/src/library/source_names.rs:43–62` 对这种混排本就自动判 `und`。v1.2.0 的壳入口在 `src-tauri/src/library/search_commands.rs:202–213`。

`crates/kinshoko-core/src/library/store.rs:75–76` 指定重判纯汉字，`crates/kinshoko-core/src/library/subscription_import/upgrade.rs:39–47` 实际只检查语言前缀。把 `crates/kinshoko-core/src/library/source_names.rs:34` 的 `fn is_han` 改成 `pub(super) fn is_han`，在 `crates/kinshoko-core/src/library/subscription_import/upgrade.rs:40–47` 替换以下判断，沿用 `source_names.rs:105–132` 忽略数字、标点的口径。

```rust
        if lang.starts_with("zh")
            && name.chars().any(source_names::is_han)
            && name.chars().filter(|c| c.is_alphabetic()).all(source_names::is_han)
        {
            let judged = source_names::detect_lang(name, lang);
            if judged != *lang {
                work_tags::set_language(tx, id, name, &judged)?;
                *lang = judged;
                changed = true;
            }
        }
```

试改后两条路径均返回 `zh-CN`。旧表没有人工标记位，此修复只解决能明确排除的混排误判。

<details>
<summary>01、02 联合复现命令（v1.2.0 生成备份，f088d0fc 恢复）</summary>

在仓库根目录用 Bash 运行，需要本地有两个 Git 对象、tar、sed、Rust 1.100 工具链和构建 core 的依赖。命令只在打印的临时目录解包、编译和恢复。实测最后两行分别是三项 `problems: []` 的核对结果和 `(0, "und")`。两处修复后的目标是 `(1, "zh-CN")`，第一项是“白”的 Pixiv 事实数，第二项是“Q版练习”的语言。

```bash
set -eu
tmp=$(mktemp -d)
echo "$tmp"
export CARGO_TARGET_DIR="$tmp/target" CARGO_PROFILE_DEV_DEBUG=0
for ref in v1.2.0 f088d0fc; do
  mkdir -p "$tmp/$ref/crates/kinshoko-core/examples"
  git archive "$ref" | tar -x -C "$tmp/$ref"
done
cd "$tmp/v1.2.0"
p=crates/kinshoko-core
sed -n '1,12p;47,48p;101,103p;106,168p' "$p/tests/portable_tags.rs" |
  sed 's|"support/|"../tests/support/|;s/^fn package_import_.*$/fn main() {/;s/雪/白500users入り/' > "$p/examples/h01.rs"
cat >> "$p/examples/h01.rs" <<'RS'
    #[path="../tests/support/backup_device.rs"] mod fixture;
    use kinshoko_core::library::SubscriptionPage;
    let d = fixture::Device::new();
    let mut dest = TagCatalog::open(&dir.path().join("dest")).unwrap();
    d.groups.import_package_with_catalog(&path, &d.main, &mut dest).unwrap();
    let png = fixture::png(&dir.path().join("42.png"), 42);
    let image = d.main.import_from_subscription(SubscriptionPage {
        source: "pixiv".into(), work_id: "42".into(), page: 0,
        original_name: "42.png".into(), page_url: "https://www.pixiv.net/artworks/42".into(),
        author: None, explicit: false, collected_at: 1700000000000,
        tags: ["白","5000users入り","Q版练习"].map(String::from).to_vec(),
    }, &std::fs::read(png).unwrap()).unwrap();
    let tag = d.main.image_tags(&image, "zh-CN").unwrap().tags.into_iter()
        .find(|t| t.tag.name == "Q版练习").unwrap();
    d.main.set_source_name_lang(&tag.tag.id, "Q版练习", "zh-CN").unwrap();
    let r = d.backup(&fixture::target(Path::new("../snap")), fixture::at(0,1));
    assert!(r.complete);
    std::fs::write("../id", r.snapshot_id).unwrap();
}
use std::path::Path;
RS
cargo +1.100 run --locked -p kinshoko-core --example h01
cd ../f088d0fc
cat > "$p/examples/h01.rs" <<'RS'
use kinshoko_core::{backup::*, reference_groups::ReferenceGroups, tag_catalog::TagCatalog};
use std::path::Path;
fn main() {
    let id = std::fs::read_to_string("../id").unwrap();
    let groups = ReferenceGroups::open(Path::new("groups")).unwrap();
    let c = TagCatalog::open(Path::new("catalog")).unwrap().inspect().unwrap();
    let r = BackupSource::open(Path::new("../snap/移动盘/kinshoko-backup")).unwrap()
        .restore(RestoreRequest::new(&id, &std::env::current_dir().unwrap().join("out"), &groups,
            Stamp::new(1792000000000,480), &c)).unwrap();
    println!("check = {:?}", r.check);
    for l in r.libraries {
        let db = rusqlite::Connection::open(l.library.root.join("library.sqlite")).unwrap();
        if !db.prepare("SELECT 1 FROM tag_source_name WHERE name='Q版练习'").unwrap().exists([]).unwrap() { continue; }
        let row: (i64, String) = db.query_row(
            "SELECT (SELECT count(*) FROM tag_fact JOIN tag_alias USING(tag_id)
              WHERE name='白500users入り' AND source='pixiv:42'), lang
             FROM tag_source_name WHERE name='Q版练习'", [], |r| Ok((r.get(0)?,r.get(1)?)))
            .unwrap();
        println!("{row:?}");
    }
}
RS
cargo +1.100 run --locked -p kinshoko-core --example h01
```

</details>

## 03 · P1 · 偏好恢复中断后，重复快捷键让启动反复失败

在 v1.0.0 的 `settings.json` 中只将 `shortcuts` 改成 `{"capture":"F3"}`，与未写出的 `pinClipboard` 默认键冲突。单独打开本机设置成功。另取正常偏好包，在恢复子进程设 `KINSHOKO_FAULT=settings_restore_after_catalog`，调用 `restore_checked`，退出码 99。清除环境变量后连续两次调用 `recover`，均得 `RestorePending(PackageSharedShortcut)`。正常快捷键对照依次为 `Ok(true)`、`Ok(false)`。可在 `crates/kinshoko-core/tests/application_settings_backup.rs:477–499` 的第 482 行后覆盖目标配置复现。

`crates/kinshoko-core/src/settings/mod.rs:247–256` 本机读取只反序列化，`crates/kinshoko-core/src/settings/preferences.rs:88–93` 规定默认键。`crates/kinshoko-core/src/application_settings_backup.rs:304–323` 校验传入包后，将未经校验的本机快照写作撤销日志。重启时第 131–149、161–169、205–213 行按外部包规则拒绝这份日志，尚未执行删除。`src-tauri/src/library.rs:263–267` 用 `?` 将错误传出插件初始化。

在第 314 行前插入 `previous.validate()?;`，让新恢复在写日志或改目录前失败。已有日志另处理，仅替换第 148 行 `read` 的函数体，保留外部 `parse` 的严格校验。这里的 `crate::json_bytes` 见 10，独立采用时可直接传 `&bytes`。

```rust
    let bytes = ApplicationSettingsBackup::read_file(path)?;
    let previous: Package = serde_json::from_slice(crate::json_bytes(&bytes))
        .map_err(SettingsBackupError::Invalid)?;
    match previous.validate() {
        Err(SettingsBackupError::PackageSharedShortcut) => previous.catalog.validate()?,
        result => result?,
    }
    Ok(previous)
```

只有撤销日志可回到原先本机已能读取的重复绑定，仍校验包格式、版本与标签目录。试改后旧日志能回滚并清除，重复绑定仍需在设置里改正。新一轮恢复会在写入前报告冲突。

## 04 · P1 · 跨卷迁移中断，源目录离线时删除唯一可访问的暂存副本

`crates/kinshoko-core/src/data_dirs.rs:212–228、303–318` 在复制**开始之前**写 `copied`。恢复时见到它就删除暂存项，即使源文件已无法访问。`src-tauri/src/data_dirs.rs:100–138、196–208` 是 Windows 正式构建未覆盖数据目录时的启动路径。这是仍需从 Roaming/Local 迁入或曾经迁移失败的设备才走的分支。

**复现。** 在临时目录中以 `D/settings.json` 作为 `legacy.roaming` 下的旧设置，用内置测试接缝模拟跨卷，在发布目录前退出子进程。

```rust
let _ = migrate_legacy_with(&to, &legacy, |from, _| {
    if from == migration_staging_dir(&to) {
        std::process::exit(99);
    }
    Err(std::io::ErrorKind::CrossesDevices.into())
});
```

`data.migrating/.migration-journal` 有 `roaming\tsettings.json` 和 `copied\tsettings.json` 两行。把 D 改名为 E，保持旧路径参数不变，调用 `migrate_legacy`。实测 `Ok(NotNeeded)`，暂存的完整设置被删除，E 上的原文件仍在。若此时把 D 接回并且目标仍空，可再次迁移。若源已丢失，暂存件一旦删除就无法借它恢复。日志不证明复制完成，不能直接把它发布成正式设置。

**修复。** 替换 `crates/kinshoko-core/src/data_dirs.rs:317`，先确认源仍在。错误由第 198–203 行转成 `legacy_intact=false`，保留日志和暂存件。试改后离线时报 `NotFound`，接回源再试得 `Migrated`。

```rust
            let source = origin.dir(legacy).join(name);
            if staged.try_exists()? && !source.try_exists()? {
                return Err(io::Error::new(io::ErrorKind::NotFound, source.display().to_string()));
            }
            remove_tree(&staged)?;
```

## 05 · P2 · 同卷暂存尚未复原，目标目录多一个文件就跳过恢复

在旧数据迁移完成第一次改名后模拟停止，`data.migrating/settings.json` 为原件，日志仅一行 `roaming\tsettings.json\n`。新建 `data/desktop.ini`，连续两次调用 `migrate_legacy`。两次均得 `NotNeeded`，正式目录没有设置，原件一直留在暂存目录。移走测试用的 `desktop.ini` 后原函数即可恢复。这里没有删除原件。

`crates/kinshoko-core/src/data_dirs.rs:192–204、365–370` 在检查暂存目录之前，先把正式目录的任何条目视作已发布。`crates/kinshoko-core/src/settings/mod.rs:258–260、392–398` 又会在没有主文件时按新安装写入默认更新通道。修复时在 `crates/kinshoko-core/src/data_dirs.rs:192` 的 `if` 分支开头插入下面的冲突检查，**不要合并或覆盖两份数据**。试改后双目录并存时得到 `AlreadyExists`，保留原件，排除冲突后迁移成功。

```rust
        if staging.try_exists().map_err(|source| MigrationError {
            source, legacy_intact: false, staging: staging.clone(),
        })? {
            return Err(MigrationError {
                source: io::ErrorKind::AlreadyExists.into(),
                legacy_intact: false,
                staging,
            });
        }
```

## 06 · P1 · 残留分级视图使升级先失败，重试却报告无需升级

从 v1.2.0 库执行 `SELECT sql FROM sqlite_schema WHERE type='view' AND name='rank_from_facts';`，把返回的原样 DDL 单独施加到已登记的 v1.0.0 样本，保留 `user_version=21`。这是模拟只恢复部分结构的旧库。正常 SQLite 事务中断不会自行留下半条 DDL。

1. `DeviceLibraries::upgrade_registered` 建好升级前副本后报 `view rank_from_facts already exists`，此时 `PRAGMA user_version` 已为 32。
2. `registrations()` 报 `unavailable: None`，再调 `upgrade_registered` 得 `Ok(None)`。
3. 将该库作为 `lastOpened`，`restore_last_opened` 仍报同名视图错误。

`crates/kinshoko-core/src/library/store.rs:304–309` 先提交编号迁移，再以另一事务安装派生表。第 355–360、401–407 行只凭 `image_fts` 缺失就重建已有视图。`crates/kinshoko-core/src/library/backup/snapshot.rs:193–208`、`crates/kinshoko-core/src/device_libraries/registration.rs:157–169` 均只按版本判断是否还要升级。

**修复该残留形态。** 用下面的代码替换 `store.rs:356–359`，保留第 360 行。只复用 DDL 完全匹配的视图，不能盲信同名异构对象。试改后显式升级返回 `Ok(Some(备份路径))`，再次启动成功。已到 32 的同形态残库也会在 `Library::open` 经 `crates/kinshoko-core/src/library/mod.rs:308–317` 重试安装。此片段不改变两次提交的边界。

```rust
        let ddl = format!(
            "CREATE VIEW rank_from_facts AS SELECT id, {} AS rank FROM image",
            super::rating::rank_from_facts_sql()
        );
        if !tx.prepare(
            "SELECT 1 FROM sqlite_schema WHERE type='view' AND name='rank_from_facts' AND sql=?1"
        )?.exists([&ddl])? {
            tx.execute_batch(&ddl)?;
        }
```

## 07 · P1 · 缺少一条触发器，升级成功后标签计数却归零

在含一张图的 v1.2.0 库执行下列 SQL。模拟旧 Pixiv 标签在第 30 步并入已有外部身份时，维护有效标签的插入触发器已丢失。

```sql
INSERT INTO tag VALUES ('old','general',1),('target','general',2);
INSERT INTO tag_source_name VALUES ('old','魔女','zh-CN','pixiv');
INSERT INTO tag_external VALUES ('witch','target');
INSERT INTO tag_fact SELECT id,'old','pixiv:1',NULL FROM image;
DROP TRIGGER mat_tag_fact_insert;
```

`upgrade_and_register` 成功，`tag_merge` 记录 `old → target`。`SELECT count(*) FROM effective_tag WHERE tag_id='target';` 得 1，换成 `effective_tag_mat` 得 0。关闭安全模式后 `Library::vocabulary` 也返回 0。保留触发器的对照两处均为 1。事实仍在，重新启动不会修复计数。

`crates/kinshoko-core/src/library/subscription_import/upgrade.rs:72–75` 调用 `crates/kinshoko-core/src/library/tags/names.rs:229–260` 先插后删。`crates/kinshoko-core/src/library/migrations/1037_materialized_search.sql:12–24` 的删除触发器仍正常，只有新关联没进入物化表。`crates/kinshoko-core/src/library/store.rs:401–417` 检查了全文表和六个统计触发器，没有检查该插入触发器。`crates/kinshoko-core/src/library/tags/read.rs:296–309` 继续读取错误的 `tag_usage`。

**修复。** 在 `store.rs:369` 前加入下列代码，在安装事务内补触发器、重放权威视图并重算直方图。只补触发器不能补回漏掉的历史行。试改后物化表和词表计数均为 1。

```rust
    if !tx.prepare(
        "SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='mat_tag_fact_insert'"
    )?.exists([])? {
        tx.execute_batch(
            "CREATE TRIGGER mat_tag_fact_insert AFTER INSERT ON tag_fact BEGIN
                 INSERT INTO refresh_tag VALUES (NEW.image_id, NEW.tag_id);
             END;
             DELETE FROM effective_tag_mat;
             INSERT INTO effective_tag_mat SELECT image_id,tag_id FROM effective_tag;"
        )?;
        tx.execute_batch(include_str!("tags/counts.sql"))?;
        super::tags::bump_revision(tx)?;
    }
```

## 08 · P1 · 普通目录成环，批量移动和旧版子树查询不返回

> **主干后续核对（`1fd1dbe1`）。** PR #1630 已处理下文的筛选、计数和删除路径。见 `crates/kinshoko-core/src/library/filter/compact.rs:158–160`、`crates/kinshoko-core/src/library/filter.rs:415–421` 和 `crates/kinshoko-core/src/library/folders.rs:254–279`。**批量移动仍会无限展开。** `crates/kinshoko-core/src/library/image_api.rs:91–98` 进入 `crates/kinshoko-core/src/library/edit.rs:224–235`，第 230 行仍是 `UNION ALL`，第 233–234 行会等到取完所有行。当前只需应用下文 `edit.rs` 的一行修复。
>
> 在 v1.3.1 样本的内存副本执行下方前两条 INSERT，另加 `INSERT INTO folder VALUES ('c','C',NULL,1,3);`。从 `1fd1dbe1` 原样提取第 229–231 行 SQL，绑定来源 `a`、目标 `c`。Python sqlite3 的 `fetchmany(8)` 实得 `a,b,a,b,a,b,a,b`，每个节点的唯一子级仍是对方。把第 230 行改成 `UNION` 后 `fetchall()` 只得 `a,b`，保留原 SQL 但把 a 的父级改成 NULL 也只得 `a,b`。这里复测的是移动查询本身，下方整条调用的超时结果以 `f088d0fc` 为准。

在 v1.3.0 或 v1.3.1 的单图样本内用同一事务建立互指目录。`PRAGMA foreign_key_check` 无输出。

```sql
BEGIN;
INSERT INTO folder VALUES ('a','A','b',0,1),('b','B','a',0,2);
INSERT INTO folder_member SELECT 'a',id,0 FROM image;
INSERT INTO smart_folder(id,name,ord,query,created_at,scope_folder_id)
VALUES ('ok','OK',0,'{"version":1,"exact":false,"conditions":[]}',0,'a');
COMMIT;
```

列表能读到 `ok`。另起子进程对该库调用 `Workspace::smart_folder_counts`，3 秒超时终止。去掉 A 的父级，计数为 1。v1.0.0 样本只执行前两条 INSERT，升级成功后调用 `Library::browse`（`BrowseScope::FolderTree { id: "a".into() }`）和 `delete_folder("a")`，分别超时。**不要在正式库运行删除实验。**

`crates/kinshoko-core/src/workspace/smart_folders.rs:274–275、315` → `crates/kinshoko-core/src/library/filter/compact.rs:154–158` → `crates/kinshoko-core/src/library/filter.rs:383–389` 使用 `UNION ALL`，递归队列一直生成 a、b。`crates/kinshoko-core/src/library/folders.rs:195–199、246–255` 删除还要等待按深度排序，深度不断增长。`crates/kinshoko-core/src/library/edit.rs:225–233` 批量移出也使用同形的单列递归。

**修复。** `filter.rs:387` 和 `edit.rs:229` 的单列 id 递归分别改成下面的连接。`folders.rs:246` 的结果含深度，单改 UNION 无效，在 `subtree` 函数开头先拒绝根节点重新出现在自身祖先链中。每个节点只有一个父级，因此从根向下可达的环必含根。

```sql
-- filter.rs
UNION SELECT folder.id FROM folder JOIN descendants ON folder.parent_id=descendants.id
-- edit.rs，在 SELECT ?1 后
UNION SELECT f.id FROM folder f JOIN subtree s ON f.parent_id=s.id
```

```rust
    if conn.prepare_cached(
        "WITH RECURSIVE parents(id) AS (
            SELECT parent_id FROM folder WHERE id=?1
            UNION SELECT f.parent_id FROM folder f JOIN parents p ON f.id=p.id
         ) SELECT 1 FROM parents WHERE id=?1"
    )?.exists([root])? {
        return Err(Error::FolderCycle);
    }
```

试改后两版智能计数均为 1，图片墙查询返回，删除得到 `FolderCycle`，未改目录。这里验证的是具体请求阻塞，未推断整个桌面进程死锁。

## 09 · P1 / P2 · 坏智能查询阻断旧库升级或拖垮全部列表

另取一个旧库，保留一条正常查询和一条截断查询。

```sql
INSERT INTO smart_folder(id,name,ord,query,created_at) VALUES
 ('ok','OK',0,'{"version":1,"exact":false,"conditions":[]}',0),
 ('bad','Broken',1,'{',0);
```

- **P2，版本 32。** v1.3.0 样本打开成功，`Library::smart_folders` 和 `Workspace::smart_folder_counts` 同时报 `EOF while parsing an object`，连 `ok` 也拿不到。将坏行改为 `UPDATE smart_folder SET query=x'7b' WHERE id='bad';`，v1.3.1 样本则报 `JSON cannot hold BLOB values`。
- **P1，模拟停在第 31 步的残库。** 在上面的 BLOB 样本执行 `INSERT INTO tag_merge SELECT 'absent',id FROM tag LIMIT 1; PRAGMA user_version=31;`。升级与重开都报 `InvalidColumnType(1, "query", Blob)`，版本保持 31。没有指向有效标签的合并记录时，`crates/kinshoko-core/src/library/smart_folders/query.rs:76–78` 会提前返回，不触发这次升级错误。

`crates/kinshoko-core/src/library/smart_folders/query.rs:68–89` 在容错解码前就强制取 String。`crates/kinshoko-core/src/library/smart_folders.rs:92–100、143–153、434` 先用 `json_array` 构造令牌，再把单行解码失败传播给整个列表。`crates/kinshoko-core/src/workspace/smart_folders.rs:274–276` 计数共用该列表。

**修复。** `query.rs:85–87` 改成以下两行，沿用原先失败分支中的 `continue`，避免因 SQL 存储类型异常中止所有查询修复。

```rust
        let Ok(raw) = row.get_ref(1)?.as_str() else { continue };
        let Ok(mut query) = decode(raw) else {
```

用下面两段依次替换 `crates/kinshoko-core/src/library/smart_folders.rs:143–146` 和第 152 行。只隔离批量读取时损坏的行，保留原始字节。按 ID 打开仍报错，未知版本仍走 `SmartFolderQueryVersion`，绝不把坏条件解释成匹配全库。

```rust
        let filter = if target.is_none() { "WHERE typeof(f.query)='text'" } else { "" };
        let mut stmt = tx.prepare(&format!(
            "{active} SELECT {STORED_COLUMNS},{FACTS} FROM smart_folder f
              JOIN active a ON a.id=f.id {filter} ORDER BY f.parent_id,f.folder_id,f.ord,f.id"
        ))?;
```

```rust
            let mut folder = match StoredSmartFolder::decode(row) {
                Err(Error::SmartFolderQuery(_))
                    if target.is_none() => continue,
                result => result?,
            };
```

试改后 31 可升到 32，两种坏值旁的 `ok` 都能列出，计数为 1。此改法让坏行在列表中暂不可见，不会修复其内容。

## 10 · P2 · 文件头多三个字节，设置回退、登记表和偏好包拒读

给 v1.0.0 的 `settings.json`、`*.kinshoko-settings` 和使用 v1.3.1 库登记生成的 `device.json` **分别**加 UTF-8 BOM，其余字节保持不变。可用 `python3 -c 'from pathlib import Path; import sys; p=Path(sys.argv[1]); p.write_bytes(bytes.fromhex("efbbbf")+p.read_bytes())' 文件副本`。

1. `AppSettings::open` 把 `forceSrgb=true` 和 `inspectorWidth=555` 读成 false 和 None，`startup_run_log()` 为 None。切换详情面板后主文件写回默认值，原始字节留在 `settings.broken.json`。
2. `DeviceLibraries::open` 返回 `Registry`，`ApplicationSettingsBackup::inspect` 返回 `Invalid`，底层均为 `expected value, line 1, column 1`。这是输入文件编码差异，未观察到旧版应用自身写出 BOM。

**修复。** 在 `crates/kinshoko-core/src/lib.rs:6` 前添加以下函数。仅在解析边界去掉一个 BOM，`crates/kinshoko-core/src/application_settings_backup.rs:139–145、220–224、300–304` 的指纹仍按原始字节计算。

```rust
pub(crate) fn json_bytes(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes)
}
```

| 位置 | 替换内容 |
| --- | --- |
| `crates/kinshoko-core/src/settings/mod.rs:250` 和 `crates/kinshoko-core/src/device.rs:124` | `serde_json::from_slice(crate::json_bytes(&bytes))` |
| `crates/kinshoko-core/src/settings/mod.rs:254` | `SettingsSnapshot::recover_switches(crate::json_bytes(&bytes))` |
| `crates/kinshoko-core/src/application_settings_backup.rs:144` | `serde_json::from_slice(crate::json_bytes(bytes))`，保留原错误映射 |

试改后保留设置、读回原登记、恢复同一个偏好包均成功。仍有其他解析错误时，`settings.broken.json` 保存未经裁剪的原文件。

## 11 · P2 · 数字字符串使无关偏好随下一次保存被覆盖

将 v1.3.1 的 `settings.json` 中 `wallDensity` 设为 `"300"`，其余保留合法类型，设置 `inspectorWidth=411`、`forceSrgb=true`、`showApproxSource=true`、`subscriptions=false`。调用 `AppSettings::open`、`remember_update_channel`、`set_inspector_open(true)`。主文件五项变成 `240 / null / false / false / false`。正常数值 300 不触发。旧值仍可从损坏副本取回。

`crates/kinshoko-core/src/settings/mod.rs:77–78、247–256` 的 u32 字段遇到字符串时整份反序列化失败。第 142–160 行仅单独恢复自启与订阅，第 392–398 行跳过自动写回，但第 438–449 行下一次用户写入会提交整份重置后的设置。

**修复。** 在第 78 行字段前加 `#[serde(deserialize_with = "read_density")]`，在结构体外增加以下解析器。只接收可无损转换的十进制整数，其他损坏仍沿用现有保守处理，范围仍由第 356–366 行约束。

```rust
fn read_density<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Density { Number(u32), Text(String) }
    match Density::deserialize(d)? {
        Density::Number(n) => Ok(n),
        Density::Text(s) => s.parse::<u32>().map_err(serde::de::Error::custom),
    }
}
```

同一样本重跑得到 `300 / 411 / true / true / false`，未产生损坏副本。

## 12 · P1 · 统一标签目录版本号和实际列不一致时无法读取全局映射

在有一条映射的 v1.3.1 `tag-catalog.sqlite` 两份独立副本上，各做一种结构错位。分别连续两次执行 `TagCatalog::open(dir).and_then(|c| c.inspect())`。

| 注入状态 | 两次均得到的结果 |
| --- | --- |
| 有列但版本回退，`PRAGMA user_version=1;` | 打开时 `duplicate column name: name_provenance` |
| 版本 5 却缺列，`ALTER TABLE library_tag_mapping DROP COLUMN name_provenance;` | 打开后检查时报 `no such column: m.name_provenance` |

`crates/kinshoko-core/src/tag_catalog.rs:266–301` 以 `CREATE TABLE IF NOT EXISTS` 初始化基础表，`crates/kinshoko-core/src/tag_catalog/names.rs:6–10` 只按版本决定是否加列，`crates/kinshoko-core/src/tag_catalog/cache.rs:128` 无条件读取这列。无法读出统一目录不代表原图或本库 `tag_fact` 被删。这里模拟残缺恢复，正常事务回滚不产生这两种状态。

**修复。** 用下列代码替换 `crates/kinshoko-core/src/tag_catalog/names.rs:8–10`，按实际列决定是否补齐。保留后续版本提升和对未来格式的拒绝。

```rust
    if !tx.prepare(
        "SELECT 1 FROM pragma_table_info('library_tag_mapping')
         WHERE name='name_provenance' COLLATE NOCASE"
    )?.exists([])? {
        tx.execute_batch(
            "ALTER TABLE library_tag_mapping ADD COLUMN name_provenance TEXT NOT NULL DEFAULT 'pending';"
        )?;
    }
```

试改后两组分别连续两次读到 1 个标签。缺列时沿用 `pending`，已经丢失的名称来源标记无法凭结构恢复，不能把所有行直接宣布为 `catalog`。
