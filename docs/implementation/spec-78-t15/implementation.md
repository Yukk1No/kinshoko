## 实现

复用 T10 `DeviceLibraries` 的固定目标任务及真实完成回执，不建立第二套导入 owner。普通 IPC 回执经 `Workspace::import_receipts` 使用与浏览相同的全部已知 provider 分级索引，包含查询范围之外和断连来源的已知 Adult。尚无分级继续可见。

默认只显示“有封印项重复，是否展开看看”。隐藏封印图身份、文件名和内容。当本次成功结果包含封印内容时，同一回执的全部成功类别一起收敛，避免用 imported/merged/refreshed/newVersion 与其他成功项做差得到封印子集数量。进行中的正常处理进度与真实读取失败/重试路径保留；保密完成回执的 done/total 同样收敛，避免与失败数做差反推封印成功数量；成功项明细、Eagle missing 数量不从保密回执返回。TaskFinished 事件使用无内容明细的传输回退；正式轮询返回检查后的回执。回收站只给通用提示，不自动恢复，也不进入预览。

明确点击后，后端从保存的真实 task/library 回执建立一次只读 capability。调用方只能提供 task identity；不能自报图片列表。预览 item 是后端生成的不透明身份，仅包含本次实际成功重复项中的 live 且全来源判为 Adult 的图。普通未知图、无关成人图、历史预览 item 和任意真实 image ID 均不能复用该 capability。

预览在专用只读 provider 中从真实原图读取一次不可变 buffer，验证 SHA 后调用既有 SDR renderer。原图、人工整理、数据库与派生缓存不写入；没有新增任何 mode 修改。解码不持 device/task 锁；结果在释放字节前再次检查会话、模式代次、回执归属、provider revision、live 状态与内容身份。关闭、失去 UI 上下文、回执撤销、下一次预览生成、切库/登记、来源移除、同模式代次更新及程序设置恢复都会使旧授权失效。程序设置恢复与 T13 的当前绑定保留逻辑共存。

最终发送复用 T17 的 `with_visibility_commit` 公共壳内许可，和安全模式设置、T13 设置恢复使用同一撤销边界。锁序为 transition（如需）→许可→device/catalog/workspace/Shell→desktop；读取与解码先释放资源锁。会话 close/dismiss、provider context 变更也在许可内提交。主窗口销毁只立即增加代次，再派发工作线程完成许可内撤销，避免主线程等待原生同步调用。

字节通过当前 receipt 的 Channel 发送，普通命令只返回确认。这里依据本机锁定的 `tauri 2.12.1/src/ipc/channel.rs`（SHA256 `9d20fad897f8377484c7bd7f63b030653501a08b36f03def9cc5123c2a98623e`）实际实现：raw 长度严格小于 1024 时直接发送 callback，长度达到 1024 时存入通用 fetch 队列。本单固定每块最多 1023 字节，每块分别在短许可和会话锁内核对同一授权及只读 provider revision，然后同步发布该块；块间释放许可和所有资源锁，结束标记也单独核对，避免关闭后的通用 fetch 留存内容。已经核验的 buffer 和 guard 对调用方保持只读，guard 仍指向 T10 同一个真实会话；每块检查该会话仍为当前授权，provider revision 改变同样撤销。前端同时等待结束标记和命令确认，撤销或错误时丢弃片段；关闭后的迟到片段不会创建 Blob。

前端 Dialog 的结构、showModal/cancel/close 与焦点生命周期直接适配固定认可原型 `prototype/reference-browser/src/components/Overlays.tsx::Dialog`。弹窗仅加载该回执返回的 opaque item，关闭撤销后端会话并撤销 Blob URL。明确同意同时绑定 task ID 与当前界面资料库上下文，换回执或换当前资料库不会短暂沿用旧同意。当前资料库变化立即卸载预览、撤销 Blob 与后端会话；T10 原任务回执及固定保存位置仍保留，返回原库也需再次明确展开。原型是体验来源，不是正式数据或原生验收。模式或工作区事件立即收敛旧回执成功统计，并增加界面代次，拒绝旧轮询的迟到响应。
