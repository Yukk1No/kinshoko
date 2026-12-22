# 新界面方向（一次性原型）

回答一个问题：抛开现有设计，主窗口该长什么样。静态页面，不用构建：在本目录执行 `python3 -m http.server 8099`，打开 <http://127.0.0.1:8099/>。

- `app.js` 界面与操作；`art.js` 用代码画的示意图；`sealbook.js` 从 `src/shell/sealbook.ts` 去掉类型得到；`fonts/` 是只含页面用字的子集。
- 不进正式程序。定下的规则写进 `design/ui-system/` 后可以删掉。
