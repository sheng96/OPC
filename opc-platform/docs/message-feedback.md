# 引用增强与用户表情反馈

## 实现范围

参考 [OPC v0.3.1 至 v0.3.2](https://github.com/Austin-Patrician/OPC/compare/v0.3.1...v0.3.2) 中的引用和消息表情体验，并按 Buddy 的远程客户端架构接入。业务处理和持久化位于 core，桌面与手机通过服务器共享同一份消息状态。

- 引用保留作者和原消息 ID，支持引用助手、执行体或自己的消息。
- 点击引用可定位原消息并高亮。历史消息继续通过分页加载，找不到时给出提示。手机单次回跳最多尝试加载 20 页。
- 桌面支持快捷表情、分类和搜索。手机使用底部表情选择面板。
- 表情可添加和取消，服务端确认成功后更新界面。失败保留原状态并提示。
- 分页历史消息通过独立通知更新，重连后刷新已加载历史。
- 手机离线发件箱会保存引用来源，引用操作保留输入中的草稿。

本次仅实现用户操作的表情反馈，未接入外部渠道原生表情和 AI 自主表情工具。

## 数据与兼容性

- 新增可选字段 `quoteMeta`、`reactions` 和 `reactionVersion`。字段随现有 SQLite 消息 payload 保存，无需新建表。
- `chat.setReaction` 接收明确的 `active` 状态。重复添加或取消不产生额外变化，服务端固定操作者为用户。
- 每条消息最多保存 12 条表情记录，仅支持已完成的文本消息。表情操作不会唤醒 Router 或调用模型。
- 旧消息直接更新持久化数据，保持原有热窗口大小。
- 操作回执、通知和快照按 `reactionVersion` 合并，避免旧数据覆盖新表情。表情通知仅更新表情字段。
- `chat.getMessages` 按会话和消息 ID 查询，每次最多 200 条，用于恢复已加载历史的反馈状态。
- 通过 `messageReactions` 协商能力。连接旧版服务器时隐藏表情操作，旧聊天和无来源元数据的 Markdown 引用仍可显示。

## 本地验证

验证日期为 2026-12-29，修改前源码为 `f9cf8f6`。

| 验证范围 | 结果 |
| --- | --- |
| 引用、表情、传输和发件箱相关测试 | 16 个文件、70 项通过 |
| core、shared、remote-protocol、renderer、mobile、server、relay 类型检查 | 全部通过 |
| 后端、桌面和手机网页构建 | 全部通过，客户端存在分包体积警告 |
| `services/server/smoke.mjs` | 通过真实本地服务器验证桌面添加、手机取消、双端通知、幂等操作、引用保存及服务重启恢复 |
| 表情操作对模型调用的影响 | 冒烟测试确认不增加模型请求 |
| 浏览器组件验证 | 桌面选择器展开、搜索及添加通过，手机引用发送、保留草稿、引用回跳和高亮通过，320 与 390 像素宽度未出现横向溢出 |
| 改动文件 ESLint | 无错误，`server.ts` 仍有一条原有 `console` 警告 |
| 全量 Vitest | 326 个文件中 316 个通过，2055 项测试通过、50 项失败、16 项跳过 |

已在独立临时目录使用修改前源码复验全量测试的 10 个失败文件。相同的 50 个失败测试均能复现，OCR 测试的符号链接初始化错误也能复现。失败涉及 Windows 符号链接与路径、SQLite 清理锁定、更新器、模型配置和日期相关主题断言。本次未调整这些无关功能。

桌面验证脚本在传输检查之后仍受 Windows 路径断言阻断，实际值为 Windows 路径，测试期望 POSIX 路径。新 RPC 参数传递另有单元测试和跨端冒烟覆盖。

浏览器验证采用实际组件及测试消息，手机页面的连接上下文为模拟数据。跨端冒烟使用独立临时数据库与本地模拟模型。尚未完成 Electron 原生窗口、Android 真机或已部署服务器的界面验收。

截图保存在 `docs/verification/`，分别为 `message-feedback-desktop.png`、`message-feedback-mobile.png` 和 `message-feedback-mobile-quotes.png`。

## 复验入口

以下命令均在 `opc-platform/` 执行。

```powershell
node services/server/build.mjs
node services/server/smoke.mjs
node apps/remote-desktop/build.mjs
node services/server/build-mobile.mjs
node node_modules/vitest/vitest.mjs run --pool threads
```

本轮验证未执行推送、发布或部署。
