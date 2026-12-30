# Repository Guidelines

个人 AI 助手 Buddy：`packages/core` 是唯一业务源码，`services/server` 为 Node 后端，电脑与手机均为连接该服务器的远程客户端。

## 项目结构

- `opc-platform/apps/renderer/src/`：React 19 电脑界面，分层 `app → pages → widgets → features → entities → shared`。
- `opc-platform/apps/remote-desktop/`：唯一 Electron 客户端，提供窗口、外链、文件传输、本机浏览器及受控桌面执行器。桌面任务业务仍由服务端 core 统一处理。
- `opc-platform/apps/mobile/src/`：Android（Capacitor）与手机浏览器端。
- `opc-platform/packages/core/src/`：不依赖 Electron 的业务、SQLite 存储与任务运行时。
- `opc-platform/packages/shared/`、`remote-protocol/`：共享类型与端到端加密协议。
- `opc-platform/services/server/`、`services/relay/`：后端（Compose 部署）与零知识中继。
- `opc-platform/resources/skills/`、`skill-packs/`：内置技能与 Office 技能包。

## 构建与开发命令

均在 `opc-platform/` 下执行，Node `>=22.19`、pnpm `10.15`：

```bash
pnpm install       # 安装依赖
pnpm server:build  # 构建 Node 后端
pnpm server:smoke  # 后端冒烟测试
pnpm build         # 构建远程客户端
pnpm dev           # 构建并启动客户端（需已部署服务器）
pnpm mobile:dev    # 手机端开发调试
pnpm test          # Vitest 全量单测
pnpm typecheck     # 全工作区类型检查
pnpm lint          # ESLint，零告警
pnpm format        # Prettier 格式化
```

## 编码风格

- 2 空格缩进、UTF-8、LF、末尾换行；TypeScript + React 函数组件，别名 `@` 指向 `apps/renderer/src`。
- 层间依赖由 `eslint.config.mjs` 强制：`shared/` 位于最底层，`packages/*` 不得反向导入 `apps/*`，renderer 禁止导入 Electron/Node 原生模块；不要放宽规则绕过约束。
- 注释用中文，只写业务原因与非直观约束；标识符用清晰英文；敏感值走环境变量或密钥加密模块，不硬编码。

## 测试规范

- 使用 Vitest（`vitest.config.ts`），仅收集 `*.test.ts(x)` 与 `scripts/*.test.mjs`，Node 环境，组件用 `react-dom/server` 渲染验证。
- 测试与被测模块同目录，命名 `<module>.test.ts`，覆盖主成功路径与直接相关的失败路径。
- 目录级验证：`pnpm server:test`（core + server）、`pnpm remote:test`（客户端构建与传输检查）。

## 提交与 PR

- 提交信息遵循 Conventional Commits：`feat:`、`fix:`、`refactor:`、`chore:`，可带范围如 `feat(remote):`。
- PR 说明变更目的、影响范围与验证命令结果；界面改动附截图，配置或协议变更注明兼容性影响。
- 发布由 `.github/workflows/release-*.yml` 按标签触发，勿提交构建产物与密钥文件（`*.jks`、`.env`）。
