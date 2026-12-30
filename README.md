<div align="center">

# Buddy

**你的个人 AI 助手（Personal Agent）—— 只管交代任务，做好了直接把结果交给你**

简体中文 · [English](./README.en.md)

**部署入口**　[在 VPS 或 NAS 上用 Docker Compose 部署并配对设备](./opc-platform/services/server/README.md)。默认只运行后端。电脑和手机通过 Tailscale 或局域网连接同一工作区。


[![Electron](https://img.shields.io/badge/Electron-43.1-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-orange.svg)](./LICENSE)

<p>
  <a href="#真实场景案例">真实案例</a> ·
  <a href="#界面与功能全景">界面导览</a> ·
  <a href="#buddy-能帮你做什么">核心能力</a> ·
  <a href="#从源码运行与开发">从源码运行</a>
</p>

<br />

<p>
  <img src="./opc-platform/vedios/buddy_home.jpeg" alt="Buddy 桌面端主界面与 Buddy Mobile 手机协同端展示" width="920" />
</p>
<p>
  <sub>桌面端主窗口（对话整理与结构化表格一键复制 TSV / 导出 CSV） · Buddy Mobile 移动端远程协同</sub>
</p>

</div>

---

## 目录

- [我为什么想做 Buddy](#我为什么想做-buddy)
- [用起来是什么体验](#用起来是什么体验)
- [真实场景案例](#真实场景案例)
- [界面与功能全景](#界面与功能全景)
- [Buddy 能帮你做什么](#buddy-能帮你做什么)
- [仓库说明与项目结构](#仓库说明与项目结构)
- [从源码运行与开发](#从源码运行与开发)
- [目前做到哪一步](#目前做到哪一步)
- [接下来想做的事](#接下来想做的事)
- [友情链接](#友情链接)
- [参与贡献与许可证](#参与贡献与许可证)

---

## 我为什么想做 Buddy

> **当前版本采用前后端分离的远程模式**。业务由自托管服务器上的 `@opc/core` 执行，电脑使用 Buddy Remote，手机连接同一服务器。电脑客户端提供窗口、外链、文件传输、本机浏览器和按需开启的桌面控制。桌面任务由服务器规划、目标电脑执行，安装和权限在电脑本机管理，详见 [Computer Use 分离部署说明](./docs/computer-use-remote.md)。本地业务后端、离线 OCR、桌宠和系统通知仍未提供。下方截图与案例包含历史版本展示，具体可用范围以当前说明为准。

这几年见过了不少 AI Agent 工具，但用下来总觉得有一道很明显的门槛：它们大多数都是程序员根据自己的习惯设计出来的——界面里喜欢夹杂着代码块、终端命令、一长串工具调用日志等，对于平时不写代码的人来说看着很懵，也不太知道该怎么下手，很容易一下子就劝退普通用户使用 AI。

但站回一个普通用户的角度，需求其实很朴素：

> **我不想学什么复杂的指令，也不想盯着屏幕看它中间折腾了多少步。我只想安排一件事，让 AI 去办，办完把能直接用的结果交到我手上就好。**

**Buddy** 就是围绕这个想法做的个人助手（Personal Agent）：

- **面向日常事务，而不是面向写代码**：重点解决整理资料、写文档/表格/PPT、处理附件、定好日常提醒与监听汇总、代查网页或跨应用整理信息这些每天都会遇到的事。
- **把执行过程藏在后面，把成品放在前面**：你可以像和助理聊天一样交代目标，过程中它自己查资料、整理格式、检查成果，不需要你一句句催；只有真正需要你扫码、登录或做关键选择时，才会弹出简单直观的确认卡片请你拍板。
- **多设备共享工作区**。电脑与手机连接同一服务器，普通任务与计划在服务器后台执行，需要操作电脑桌面的任务依赖目标电脑在线。

---

## 用起来是什么体验

```mermaid
flowchart LR
    A["用大白话交代一件事"] --> B["Buddy 在后台接手推进"]
    B -->|"绝大多数时候"| C["不拿中间过程打扰你，做好后直接把成品交给你"]
    B -->|"遇到需要扫码、登录或确认时"| D["给你看截图和简单选项，你点一下确认，它接着收尾"]
```

- **轻聊和派事都在同一个对话里**：简单问题直接回答；碰到耗时多、步骤繁琐的任务，它会悄悄在后台处理，你随时可以切去干别的事，或者继续问它其他问题。
- **结果直接能看能用**：生成的 Word、Excel、PPT、PDF、Markdown、图片与视频会以成品卡片或内嵌预览形式呈现，并自动归入产出库，不用翻找目录或看终端输出。
- **记住你的习惯**：通过服务器工作区中的 Markdown 长期记忆（个人画像、长期铁律、避坑手册与专题笔记），它会持续记住你的称呼、偏好与规范，下次不用重复交代背景。

---

## 真实场景案例

### 1. 生活代办：帮我点杯咖啡，算好券只等你扫码

一句话交代后，Buddy 在后台完成选品与优惠计算（原价 ¥20 → 券减 ¥3.40 → 实付 ¥16.60），仅在最后支付环节弹出干净的微信扫码卡片；如果临时改变主意，也能一句话随时取消订单。

<div align="center">
  <img src="./opc-platform/vedios/buddy_case_buy_coffee.png" alt="瑞幸咖啡点单与微信扫码支付确认卡片（已脱敏）" width="860" />
</div>

### 2. 多模态创作：一句话直出角色三视图设定稿

自动完成生图并在对话流内直接交付 1536×1024 `front / side / back` 全身三视图，同时主动提示是否需要继续提取色号清单或微调造型细节。

<div align="center">
  <img src="./opc-platform/vedios/buddy_case_generate_photo.png" alt="角色三视图设定图对话直出" width="860" />
</div>

### 3. AI 视频生成：文生视频成品直接在对话内播放

按自然语言描述生成 10 秒 864×496（24fps H.264）文生视频，生成完毕直接内嵌播放器供试看，并附带核验后的视频规格摘要。

<div align="center">
  <img src="./opc-platform/vedios/buddy_case_generate_video.png" alt="AI 文生视频在对话内直接嵌入播放器" width="860" />
</div>

### 4. 长文档排版交付：内置 PDF 全功能预览

把复杂行程策划排版成 32 页图文并茂的《美西自驾 10 天》PDF 报告；点击成品卡片即可在应用内唤出缩略图导航、缩放与一键保存预览器。

<div align="center">
  <img src="./opc-platform/vedios/buddy_preview_pdf_media.png" alt="应用内内置 PDF 预览器查看 32 页自驾攻略" width="860" />
</div>

---

## 界面与功能全景

### 定时计划与实时监听（Schedules & Live Watchers）

支持一次性提醒与每日、工作日、每周、每月固定计划（如结合本地天气与你的个人画像自动给出傍晚穿衣建议、工作日早间单词打卡）；已结束计划默认折叠收纳，同页还集成 **Live Watchers（实时监听）** 持续观测网页、接口、日志或推送流并在满足条件时唤醒分析。

<div align="center">
  <img src="./opc-platform/vedios/buddy_schedules.png" alt="Buddy 定时计划与实时监听面板" width="880" />
</div>

### 产出库：所有成品自动沉淀归档（Library）

所有对话和后台任务生成的文件与视觉素材会自动按来源任务聚合到 **产出库**，支持按 **Files（文档数据）** 与 **Media（媒体画廊）** 分类检索、预览与批量管理，不再淹没在漫长的聊天记录里。

<div align="center">
  <img src="./opc-platform/vedios/buddy_library_files.png" alt="产出库 Files 文档列表视图" width="860" />
  <br />
  <sub><strong>Files（文档与结构化数据视图）</strong></sub>
</div>

<br />

<div align="center">
  <img src="./opc-platform/vedios/buddy_library_media.png" alt="产出库 Media 媒体画廊视图" width="860" />
  <br />
  <sub><strong>Media（图片与地图素材画廊）</strong></sub>
</div>

### 手机远程协同（Buddy Mobile）

配套 **Buddy Mobile（Android / Capacitor，也支持手机浏览器）** 连接同一服务器工作区，通过加密 RPC（ECDH P-256 + AES-256-GCM）发消息、查看计划、任务及产出。手机使用 `standard` 权限，不获得可信电脑的配置管理权限，也不能操作电脑桌面。设置 `BUDDY_IMAGE_TARGET=with-mobile` 后，浏览器入口为 `/mobile/`，必须使用有效 HTTPS；部署与配对步骤见[部署指南](./opc-platform/services/server/README.md)。

<div align="center">
<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./opc-platform/vedios/buddy_phone_chat.png" alt="Buddy Mobile 手机端对话与语音交互界面" width="270" />
      <br />
      <sub><strong>手机端对话</strong>：连接服务器共享工作区（历史界面展示）</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./opc-platform/vedios/buddy_phone_library.png" alt="Buddy Mobile 手机端产出库文档列表" width="270" />
      <br />
      <sub><strong>手机端产出库</strong>：随时查阅服务器生成的分析报告</sub>
    </td>
  </tr>
</table>
</div>

### 个性化设置与智能节气主题（Settings & Themes）

清晰的分组式设置中心覆盖外观、记忆与行为策略、多模态模型中心、运行时沙箱、技能与扩展、外部应用渠道与手机远程连接；内置跟随系统的深浅模式、界面缩放、字体选择以及可随二十四节气与传统节日自动切换的顶部装饰主题。

<div align="center">
  <img src="./opc-platform/vedios/buddy_settings.png" alt="Buddy 设置界面与智能节气节日主题展示" width="880" />
</div>

---

## Buddy 能帮你做什么

### 1. 日常办公与多格式成品输出
- 把零散想法、会议纪要、多份网页或文档汇总成结构清晰的汇报、文案或行动清单；表格结果支持直接复制 TSV 或导出 CSV。
- 支持生成并直接在应用内预览 **Word（`.docx`）、Excel（`.xlsx`）、PPT（`.pptx`）、PDF、Markdown、图片与视频**。
- **划词多语种翻译**：在聊天消息或 Markdown/文本预览中划选文本或右键呼出翻译浮窗，支持 14 种语言、流式译文展示，并可在设置中为翻译指定独立轻量化模型。
- 图片需主动上传到服务器；当前客户端不提供本机离线 OCR 或截屏识别。

### 2. 定时计划与持续实时监听
- 用自然语言或可视化面板设定一次性提醒，或每天、工作日、每周、每月的固定任务，到点自动执行并把结果送回对话或外部渠道。
- **实时监听（Live Watchers）** 的 HTTP 轮询、WebSocket、SSE、Webhook 与文件观测由服务器执行，文件路径属于服务器工作区。需要本机界面的操作通过已授权电脑的浏览器或桌面能力执行。

### 3. 在服务器后台处理任务与扩展
- 任务、模型调用和支持的网络工具在服务器执行，桌面控件读取、截图、输入、点击和应用窗口操作由已开启控制的目标电脑执行。具体系统可用范围与验收边界见 [恢复说明](./docs/computer-use-remote.md)。
- 支持按需连接 MCP 扩展与内置技能包（Office 文档加工、合同阅读、差旅规划、照片隐私脱敏、音视频处理等）。

### 4. 在你常用的聊天工具与手机端呼唤它
- 除桌面应用外，支持接入 **飞书 / Lark、钉钉、企业微信、Slack、Telegram、QQ 机器人、GitHub**。
- 配套 **Buddy Mobile**，出门在外也能通过可信私网或有效 HTTPS 连接服务器共享工作区。

### 5. 透明记忆与共享设置
- **先连接再使用**：打开电脑客户端后先配对服务器，并由管理员批准为 `desktop`，再进入原桌面业务界面和模型设置。模型服务仍需自备 API Key 或账号授权。
- **透明可控的长期记忆（Markdown-First）**：个人画像、长期铁律、避坑手册与专题笔记以 Markdown 存放在服务器数据卷中并支持快照回滚，不会自动读取客户端电脑文件。
- 当前版本不提供独立桌宠或本机系统通知。

---

## 仓库说明与项目结构

当前唯一运行架构为 **`@opc/core` 业务 → 服务器 Node 服务 → Buddy Remote 原 React 桌面界面 / Buddy Mobile 手机端**。[部署指南](./opc-platform/services/server/README.md)介绍了如何通过 `services/server/compose.yaml` 部署后端，以及用局域网、Tailscale 或有效 HTTPS 配对客户端。核心业务只有 `packages/core` 一份源码，不再保留原桌面本地模式或兼容主进程 facade。

> Git 仓库初始化在当前根目录 `OPC/`，主应用与子包均位于 [`./opc-platform/`](./opc-platform) 下。

```text
OPC/
├── LICENSE                           # PolyForm Noncommercial License 1.0.0 非商用许可协议
├── README.md                         # 本说明文档（简体中文）
├── README.en.md                      # 英文版说明文档（English）
└── opc-platform/                     # Buddy 全平台工作区
    ├── apps/
    │   ├── remote-desktop/           # Electron 客户端、本机浏览器与受控桌面执行器
    │   ├── renderer/src/             # 原 React 19 桌面业务界面，必须连接服务器
    │   └── mobile/src/               # Buddy Mobile（Android / Capacitor 与手机浏览器）
    ├── packages/
    │   ├── core/                     # 不依赖 Electron 的核心业务、存储和任务运行时
    │   ├── shared/                   # 共享领域类型、IPC 契约与通用工具
    │   └── remote-protocol/          # 服务器与电脑/手机的端到端加密通信协议
    ├── services/
    │   ├── server/                   # 可独立运行的 Node 后端、Docker Compose 与设备管理
    │   └── relay/                    # 零知识加密 WebSocket 中继服务（Docker 可自部署）
    ├── resources/
    │   ├── skills/                   # 内置通用技能（合同阅读、差旅、会议纪要、文件整理、视频制作等）
    │   └── skill-packs/              # Office 文档处理与转换技能包（Word / Excel / PPT / PDF）
    ├── scripts/                      # 辅助构建与资源脚本
    ├── build/                        # 应用图标与 macOS 权限配置
    ├── vedios/                       # 桌宠原始动效视频与 README 展示截图
    └── package.json                  # Workspace 脚本与依赖管理
```

---

## 从源码运行与开发

如果你想从源码把 Buddy 跑起来或基于它做二次定制：

### 环境准备

- **Node.js**：`>= 22.19.0`
- **pnpm**：建议使用 `pnpm@10.x`（项目配置为 `pnpm@10.15.0`）
- **原生模块编译环境**（仅本机运行或测试服务器 Node 后端时需要 `better-sqlite3` 的 Node ABI；客户端不启动本地 SQLite 后端）：
  - **Windows**：Visual Studio 生成工具（桌面 C++ 开发）与 Python
  - **macOS**：Xcode Command Line Tools（`xcode-select --install`）
  - **Linux**：`build-essential`、`python3`、`make`

### 拉取并启动

```bash
# 1. 克隆仓库
git clone https://github.com/sheng96/OPC.git

# 2. 进入应用工程目录
cd OPC/opc-platform

# 3. 安装依赖（客户端不需要离线 OCR 模型）
pnpm install

# 4. 先按 services/server/README.md 部署服务器，再启动远程客户端
pnpm dev
```

### 常用脚本（在 `OPC/opc-platform/` 下执行）

```bash
pnpm dev           # 构建并启动唯一 Buddy Remote 客户端，必须连接服务器
pnpm build         # 构建 Buddy Remote 界面、本机桥与受控桌面执行器
pnpm start         # 启动已构建的 Buddy Remote 客户端
pnpm pack:mac      # 打包 macOS .app（未签名）
pnpm dist:mac      # 打包 macOS 安装镜像（未签名）
pnpm dist:win      # 打包 Windows NSIS 安装包与 ZIP 便携版
pnpm dist:win:portable # 仅打包 Windows ZIP 便携版
pnpm dist:linux    # 打包 Linux AppImage / deb / rpm
pnpm mobile:dev    # 启动 Buddy Mobile 前端开发调试
pnpm mobile:apk:android # 构建 Android 安装包
pnpm server:pack   # 生成独立后端部署包
pnpm server:build  # 构建独立服务器 Node 后端
pnpm server:mobile # 构建服务器提供的 /mobile/ 手机静态界面
pnpm typecheck     # TypeScript 全量类型检查
pnpm lint          # ESLint 代码规范检查（--max-warnings 0）
pnpm test          # Vitest 单元测试
```

---

## 目前做到哪一步

Buddy 目前处于**早期快速迭代阶段**，默认 `dev/build/start/dist:win` 已统一到远程客户端，不再运行旧 electron-vite 本地后端：

- 对话、后台任务、模型配置、记忆、渠道、计划与产出由服务器和核心包持有；电脑与手机只连接这一份工作区。需自备模型服务 API Key 或对应账号授权（未内置免费额度）。
- 截图与案例来自历史版本。部署新版本时，请按部署指南验证服务健康状态并为每台设备单独配对。

---

## 接下来想做的事

- [ ] 让界面继续“少一点参数、多一点直接能用的结果”，进一步隐藏非技术用户不需要看到的内部状态
- [ ] 提供 Windows / macOS / Linux 开箱即用的正式签名安装包，降低非开发者安装门槛
- [ ] 打磨更多面向日常办公与信息整理的预设模板和技能场景
- [ ] 完成自托管远程模式的电脑安装、容器部署与 iOS/Android HTTPS 浏览器实机回归
- [x] 补全并确定仓库根目录的非商用许可协议（[`LICENSE`](./LICENSE)，PolyForm-Noncommercial-1.0.0）

---

## 友情链接

- **[LINUX DO](https://linux.do/)** — 真诚、友善、团结、专业，共建你我引以为荣之社区。Buddy 的很多反馈和建议都来自这里，感谢佬友们。

---

## 参与贡献与许可证

如果你也赞同「AI 助手应该服务于普通人、而不是让普通人先学会像程序员一样操作工具」，欢迎通过 Issue 聊你的使用场景与建议，或者直接提 PR 一起完善它：

1. Fork 本仓库并创建你的修改分支
2. 在 `OPC/opc-platform/` 下完成修改后运行基础校验：
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```
3. 提交 Pull Request，说明你解决的场景或问题

**补充文档与许可证**：
- 手机远程加密中继部署说明见 [`opc-platform/services/relay/README.md`](./opc-platform/services/relay/README.md)。
- 本项目采用 **[PolyForm Noncommercial License 1.0.0](./LICENSE)**（[`PolyForm-Noncommercial-1.0.0`](https://polyformproject.org/licenses/noncommercial/1.0.0)）授权：
  - **非商业场景可自由使用**：个人学习、研究测试、业余项目、教育/科研及公益机构等非商业用途均可免费使用、修改与分发（分发时需保留本协议文本或协议链接及声明）。
  - **商业用途需单独授权**：任何商业目的的使用、分发、集成或商业服务均不在本协议授权范围内；如需商业授权，请通过仓库 Issue 或联系维护者单独获取许可（[`opc-platform/package.json`](./opc-platform/package.json) 保留 `"private": true` 以防止误发布至 npm）。
