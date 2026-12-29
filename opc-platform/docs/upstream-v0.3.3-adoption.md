# v0.3.3 上游改进吸收记录

## 对照范围

对照 [上游 v0.3.2 至 v0.3.3](https://github.com/Austin-Patrician/OPC/compare/v0.3.2...v0.3.3)，以本地 `7fa21a2` 为修改起点。上游包含三个提交。

- [0496386](https://github.com/Austin-Patrician/OPC/commit/0496386c88153c485db68d2b0233c1428c261524) 调整上下文组织和前缀缓存。
- [68bd5f7](https://github.com/Austin-Patrician/OPC/commit/68bd5f7d8a00b82cdb488b539ec0212e13dd672d) 优化路由回复速度。
- [4697e0b](https://github.com/Austin-Patrician/OPC/commit/4697e0bd2760c78acaa7e4b73464a4af8f031a0f) 调整引用和提问界面。

本轮按 Buddy 的服务端与远程客户端架构适配。业务代码仍位于 `packages/core`，沿用现有服务器和桌面、手机连接方式。

## 已吸收的六组改进

| 改进                   | 本地实现                                                                               | 预期收益                                         |
| ---------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Router 上下文增量更新  | 画像、规则、偏好、日期、工作线、定时计划和 MCP 告警分块计算指纹，仅追加变化部分        | 减少重复上下文，保持历史前缀稳定                 |
| 稳定能力目录与流式进度 | 能力、技能和服务目录稳定排序，MCP 实时状态独立同步，文字进度间隔设为 50 毫秒           | 减少连接状态对缓存的干扰，更及时传递生成中的文字 |
| Worker 稳定约束        | 画像和长期规定放在任务详情之前，续跑、转向、压缩与中断重试时同步必要更新               | 新任务可共享更长前缀，续跑能感知约束变化         |
| 任务完成即时通知       | 终态落盘后唤醒等待者，先订阅再读取，保留超时轮询兜底                                   | 正常通知路径无需等待最长 2 秒的轮询间隔          |
| 模型接口兼容           | 按模型和 API 查找兼容元数据，传递思考档位映射，为中转补齐缓存参数和推理能力兜底        | 减少中转协议不匹配，保留显式关闭推理的设置       |
| 浏览器启动与记忆召回   | 优先启动原生浏览器控制程序，缺失或不可执行时回退包装器，自动记忆召回过滤寒暄与高频虚词 | 减少包装器启动步骤和无关记忆注入                 |

收益尚未在真实付费模型上量化。已检查本地模型请求体并确认前缀保持一致，实际缓存命中率、费用和首字延迟仍取决于供应商。

## 本地补充的恢复保护

- 指纹保存在现有 `app_setting` 的 `router.context.delta_state.v1` 项中。未变化的轮次不重复写入。
- 初始快照在输入成功处理后提交。提交前失败时，重试仍携带完整更新。
- 清空整块信息时发送明确撤销提示。更新同名部分时完整替换旧内容，防止已删除偏好继续生效。
- 清理焦点、手动压缩或上下文起点变化后重新提供快照。进程重启可恢复指纹。
- 保留近期关注的过期提醒。日期单独成块，通常跨日仅更新日期，达到过期阈值时仍会更新画像提醒。
- 不再自动重写已结束工作线的历史消息，保留现有压缩和中断裁剪能力。已完成工作线可按 ID 召回。
- Worker 的约束缓存跟随会话与上下文起点。转向、空约束和中断后都会重新同步，异常未完成的轮次不会吞掉后续更新。
- 即时完成通知按任务隔离，等待结束或取消后会清除订阅与计时器。没有通知时继续使用原有轮询。

## 本轮保留的现有行为

| 上游变化                           | 本轮取舍                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------------- |
| 独立待办与主动跟进系统             | 后续可单独吸收，需要同时完成 core、服务器、桌面和手机的数据、提醒与操作入口        |
| 固定 MCP 网关                      | 有利于稳定工具定义，本轮保留现有按需发现、权限与审批流程，避免工具命名和策略迁移   |
| 文件成品显式发布                   | 方向值得吸收，需要迁移任务契约和历史产物，本轮保留现有输出验收与产出库行为         |
| 富文本引用编辑器及消息侧边操作     | 本轮保留刚完成的跨端引用、草稿恢复、历史回跳和表情同步，后续可独立改善选区引用体验 |
| 浏览器快照、批处理和风险识别重构   | 后续可单独验证，本轮只吸收原生程序查找，保留现有受限域名、模拟人工输入与审批默认值 |
| Windows 命令策略调整               | 涉及执行与审批边界，本轮沿用现有策略                                               |
| 默认长缓存、取消 Worker 思考上限   | 保留当前短缓存和思考设置，避免同时改变费用与模型行为                               |
| 新增模型名称和价格、运行时依赖升级 | 本轮未增加静态模型条目或升级依赖，避免把示例供应商目录当作已验证的通用可用模型     |

本轮没有变更远程协议、数据库表结构、桌面或手机界面。

## 验证

验证日期为 2026-12-29。

| 范围               | 结果                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------- |
| 相关模块复验       | 13 个测试文件，136 项通过                                                                    |
| 类型检查           | core、shared、remote-protocol、renderer、mobile、server、relay 全部通过                      |
| 改动文件 ESLint    | 零错误、零警告                                                                               |
| 后端构建           | 通过，保留原有动态与静态导入重叠提示                                                         |
| 真实本地服务器冒烟 | 跨端聊天、头像、表情、引用、重启恢复和重置通过                                               |
| 上下文请求体检查   | 连续请求历史前缀一致，偏好变更与清除按增量生效，重启后无需重复初始快照，重置后会补回初始快照 |

冒烟使用独立临时数据和本地模拟模型，没有请求付费供应商。浏览器程序选择使用临时文件验证，没有执行真实浏览器操作。未进行线上部署、Electron 原生窗口或 Android 真机验收。

全量 Vitest 以 4 个并发复验，共 328 个文件，其中 318 个通过。2080 项测试通过、50 项失败、16 项跳过。

50 个失败与本轮开始前保留的报告逐项一致，未增加失败项。它们涉及 Windows 符号链接与路径、SQLite 清理锁定、更新器、模型配置和日期相关主题断言。OCR 测试另外仍有符号链接初始化错误。本轮比对了既有报告，没有再次展开旧源码复跑这些基线失败。

首次高并发检查还出现了三处超时及一处断连宽限期断言失败，降低并发后的完整复验已通过这些用例，未放宽测试超时或断言。

0.1.25 发布前补充验证中，手机端及 Android 打包脚本共 19 个测试文件、97 项测试全部通过，桌面客户端构建通过。桌面连接检查通过传输、打包入口、单实例和更新策略检查后，在既有的壁纸路径断言处失败。该断言硬编码 `/tmp/wp/wp-abc.png`，Windows 实际返回 `C:\tmp\wp\wp-abc.png`。对应检查脚本相对 0.1.24 未变动，发布流程仍会在 Linux 上执行完整检查。

## 复验命令

以下命令均在 `opc-platform` 目录执行。

```powershell
node node_modules/vitest/vitest.mjs run packages/core/src/router/routerContextDelta.test.ts packages/core/src/router/routerCapabilities.test.ts packages/core/src/work/harnessBrain.test.ts packages/core/src/models/runtime.test.ts packages/core/src/browser/install.test.ts packages/core/src/memory/memorySearchIndex.test.ts packages/core/src/memory/markdownMemoryStore.test.ts packages/core/src/work/durableWorkRunner.test.ts packages/core/src/work/taskTerminalSignal.test.ts packages/core/src/data/companyDatabase.test.ts packages/core/src/memory/memoryReflector.test.ts packages/core/src/remote/remoteGatewayServer.test.ts packages/core/src/preview/docPreviewService.test.ts --maxWorkers=4
node node_modules/typescript/bin/tsc -p packages/core/tsconfig.json --noEmit
node node_modules/typescript/bin/tsc -p services/server/tsconfig.json
node services/server/build.mjs
node services/server/smoke.mjs
```
