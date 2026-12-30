<div align="center">

# Buddy

**A Personal AI Agent for Everyday Work — Hand over a task, get the finished result**

[简体中文](./README.md) · English

[Deploy on a VPS or NAS with Docker Compose and pair your devices](./opc-platform/services/server/README.md). The default image runs the server only. Computers and phones share one workspace over Tailscale or LAN.


[![Electron](https://img.shields.io/badge/Electron-43.1-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License](https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-orange.svg)](./LICENSE)

<p>
  <a href="#real-world-cases">Real-World Cases</a> ·
  <a href="#product-tour">Product Tour</a> ·
  <a href="#what-buddy-helps-with">Capabilities</a> ·
  <a href="#running-from-source">Run from Source</a>
</p>

<br />

<p>
  <img src="./opc-platform/vedios/buddy_home.jpeg" alt="Buddy Desktop workspace and Buddy Mobile companion showcase" width="920" />
</p>
<p>
  <sub>Desktop workspace (clean conversation & structured tables with TSV copy / CSV export) · Buddy Mobile remote companion</sub>
</p>

</div>

---

## Table of Contents

- [Why I Built Buddy](#why-i-built-buddy)
- [How It Feels to Use](#how-it-feels-to-use)
- [Real-World Cases](#real-world-cases)
- [Product Tour](#product-tour)
- [What Buddy Helps With](#what-buddy-helps-with)
- [Repository Layout](#repository-layout)
- [Running from Source](#running-from-source)
- [Where Things Stand](#where-things-stand)
- [What's Next](#whats-next)
- [Friendly Links](#friendly-links)
- [Contributing & License](#contributing--license)

---

## Why I Built Buddy

> **This version uses a self-hosted server with remote clients.** `@opc/core` runs business logic on the server. Buddy Remote provides the desktop UI, file transfers, local browser access, and optional computer desktop control. The server plans desktop tasks and the selected computer executes them. Installation and OS permissions are managed on that computer. See the [Computer Use deployment guide](./docs/computer-use-remote.md) for setup and validation limits. The local business backend, offline OCR, desktop mascot, and system notifications remain unavailable. Screenshots and cases below include historical versions.

Most AI agents today still look and feel like they were built exclusively for software engineers—screens full of code blocks, terminal commands, and endless step-by-step tool logs that everyday users neither understand nor care to read.

For most people, what they actually want from an AI assistant is simple:

> **Let me explain what I need done in plain language, handle it in the background, and hand me the finished result when it's ready—without making me babysit every intermediate step.**

That is why I built **Buddy** as a **Personal Agent** desktop application:

- **Made for everyday work, not coding**: Focused on pulling information together, turning rough notes into Word documents, spreadsheets, slides, or PDFs, managing recurring reminders and monitors, and handling routine web or app errands.
- **Quiet execution, clear deliverables**: You talk to Buddy like you would to an assistant. It handles research, formatting, and checks quietly in the background—and only interrupts when it genuinely needs your confirmation or a quick login/payment scan.
- **A shared workspace across devices**. Computers and phones connect to the same server. Server tasks and schedules continue independently. Tasks that operate a computer desktop require that computer to remain online.

---

## How It Feels to Use

```mermaid
flowchart LR
    A["Describe what you need in plain words"] --> B["Buddy handles it in the background"]
    B -->|"Most of the time"| C["No noisy step logs — just the finished deliverable when ready"]
    B -->|"Only when sign-in or approval is needed"| D["Shows a clear preview & one-click confirmation, then wraps up"]
```

- **Chat and task handoff in one place**: Quick questions get instant replies; heavier multi-step errands run quietly in the background while you keep moving or chat about something else.
- **Results you can actually open**: Created `.docx`, `.xlsx`, `.pptx`, `.pdf`, Markdown, images, and videos appear as clean inline deliverables and are automatically organized in your Library—no digging through workspace folders or parsing raw execution traces.
- **Remembers how you like to work**: With transparent Markdown-first memory in the server workspace, Buddy keeps track of your preferences and standing conventions without nagging repeats.

---

## Real-World Cases

### 1. Everyday Errand: Order Coffee & Surface Only the Payment QR

Ask in one sentence; Buddy picks the drink and applies coupons in the background (¥20 → -¥3.40 coupon → ¥16.60), then surfaces a clean WeChat Pay QR card for final scan confirmation—and cancels cleanly if you change your mind.

<div align="center">
  <img src="./opc-platform/vedios/buddy_case_buy_coffee.png" alt="Luckin Coffee order flow with masked WeChat Pay QR confirmation card" width="860" />
</div>

### 2. Visual Creation: Inline 3-View Character Turnaround Sheet

Generates a crisp 1536×1024 `front / side / back` character turnaround sheet straight into the chat thread, complete with follow-up options to extract color palettes or iterate on details.

<div align="center">
  <img src="./opc-platform/vedios/buddy_case_generate_photo.png" alt="Three-view character turnaround generated inline in chat" width="860" />
</div>

### 3. AI Video Generation: Playable Text-to-Video Right Inside Chat

Turns a descriptive prompt into a verified 10-second 864×496 (24fps H.264) clip embedded directly inside an inline media player for instant playback.

<div align="center">
  <img src="./opc-platform/vedios/buddy_case_generate_video.png" alt="AI text-to-video deliverable with embedded inline player" width="860" />
</div>

### 4. Long-Form Deliverables: Built-In PDF Viewer & Reader

Compiles multi-day travel research into a formatted 32-page PDF guide with custom cover art, ready to browse page-by-page with thumbnails, zoom controls, and one-click export inside the app.

<div align="center">
  <img src="./opc-platform/vedios/buddy_preview_pdf_media.png" alt="Built-in multi-page PDF previewer showing a 32-page travel guide" width="860" />
</div>

---

## Product Tour

### Schedules & Live Watchers

Configure one-time reminders or weekday/daily/weekly/monthly routines—such as weather-aware outfit tips tailored to your profile or daily vocabulary cards—with upcoming countdowns and collapsed completed items. **Live Watchers** run on the server for supported HTTP, WebSocket, SSE, Webhook, and server filesystem sources, not files or graphical browsers on your computer.

<div align="center">
  <img src="./opc-platform/vedios/buddy_schedules.png" alt="Buddy Schedules and Live Watchers overview" width="880" />
</div>

### Deliverable Library (`Files` & `Media`)

Every generated document, structured dataset, and visual asset from past conversations is automatically indexed by source task inside the **Library**, split cleanly between **Files** and a visual **Media** gallery.

<div align="center">
  <img src="./opc-platform/vedios/buddy_library_files.png" alt="Library Files view showing task-grouped outputs" width="860" />
  <br />
  <sub><strong>Files (Reports, JSON &amp; Research Documents)</strong></sub>
</div>

<br />

<div align="center">
  <img src="./opc-platform/vedios/buddy_library_media.png" alt="Library Media visual grid view" width="860" />
  <br />
  <sub><strong>Media (Generated Images, Maps &amp; Visual Assets)</strong></sub>
</div>

### Mobile Companion (`Buddy Mobile`)

**Buddy Mobile** (Capacitor Android or a phone browser) connects to the same server through encrypted RPC (`ECDH P-256 + AES-256-GCM`) for chat, schedules, tasks, and files. Phones receive `standard` permission, not trusted-computer configuration access or computer desktop control. With `BUDDY_IMAGE_TARGET=with-mobile`, the browser entry is `/mobile/` and requires valid HTTPS. See the [server deployment guide](./opc-platform/services/server/README.md) for pairing and network setup.

<div align="center">
<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./opc-platform/vedios/buddy_phone_chat.png" alt="Buddy Mobile chat view with voice controls and desktop sync" width="270" />
      <br />
      <sub><strong>Mobile Chat</strong>: Server shared workspace (historical UI)</sub>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./opc-platform/vedios/buddy_phone_library.png" alt="Buddy Mobile Files library view" width="270" />
      <br />
      <sub><strong>Mobile Library</strong>: Read server reports &amp; notes on the go</sub>
    </td>
  </tr>
</table>
</div>

### Settings & Seasonal Themes

Structured preference categories cover appearance, memory & event routing, multi-modal model configuration, sandbox runtimes, skills & MCP extensions, messaging channels, and mobile pairing—complete with System/Light/Dark modes, UI scaling, typography choices, and **Smart Festival & Seasonal Themes**.

<div align="center">
  <img src="./opc-platform/vedios/buddy_settings.png" alt="Buddy Settings panel showcasing appearance, scale, typography, and seasonal themes" width="880" />
</div>

---

## What Buddy Helps With

### 1. Everyday Documents & Rich Deliverables
- Synthesize scattered notes, meeting takeaways, or web findings into structured reports, briefs, or action lists; copy inline tables directly as TSV or export as CSV.
- Generate and preview **Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PDF, Markdown, images, and videos** inside the app.
- **Selection & Context-Menu Translation**: Highlight any Markdown passage in chat or document previews (or right-click) for instant streaming translation across 14 target languages—optionally backed by a dedicated lightweight translation model.
- Images must be explicitly uploaded to the server; this client does not provide local offline OCR or screenshot recognition.

### 2. Schedules, Reminders & Live Watchers
- Create one-time reminders or daily, weekday, weekly, and monthly routines in natural language or through the visual planner.
- **Live Watchers** track supported HTTP APIs, WebSockets, SSE streams, Webhooks, and server filesystem sources. Local UI actions use the browser or desktop capability of an authorized computer.

### 3. Background Tasks & Extensions on the Server
- Tasks, model calls, and supported network tools run on the server. Desktop observation, screenshots, input, clicks, and window operations execute on the selected computer with desktop control enabled. See the [restoration guide](./docs/computer-use-remote.md) for OS support and validation limits.
- Extend capabilities with MCP servers and bundled skill packs (Office document processing, contract reading, travel planning, photo privacy masking, video production, and more).

### 4. Reachable from Your Daily Messaging Apps & Phone
- Optionally connect **Feishu / Lark, DingTalk, WeCom, Slack, Telegram, QQ Bot, or GitHub** so requests sent from external chats flow straight into your Buddy workspace.
- Pair **Buddy Mobile** with the shared server workspace over a trusted private network or valid HTTPS to stay connected away from your desk.

### 5. Transparent Memory & Shared Settings
- **Connect first**: Pair the computer with the server and have an administrator approve it as `desktop` before entering the original desktop business UI and model settings. Bring your own model-provider API key or authorized account.
- **Markdown-First Memory**: Your profile, standing rules, pitfall playbook, and topic notes live in the server data volume with rollback snapshots. The client does not automatically read computer files.
- This version does not provide a standalone desktop mascot or native system notifications.

---

## Repository Layout

The only runtime architecture is **`@opc/core` business logic → self-hosted Node server → Buddy Remote original React desktop UI / Buddy Mobile**. The [deployment guide](./opc-platform/services/server/README.md) uses `services/server/compose.yaml` and covers LAN, Tailscale, and valid HTTPS. `packages/core` is the single source of business logic; the original local desktop mode and main-process compatibility facades are no longer retained.

> **Note**: Git lives at the root directory (`OPC/`), while the Electron, React, and Mobile workspace sits inside [`./opc-platform/`](./opc-platform).

```text
OPC/
├── LICENSE                           # PolyForm Noncommercial License 1.0.0
├── README.md                         # Simplified Chinese README
├── README.en.md                      # This file (English)
└── opc-platform/                     # Multi-package desktop & mobile workspace
    ├── apps/
    │   ├── remote-desktop/           # Electron client, local browser, and controlled desktop executor
    │   ├── renderer/src/             # Original React 19 desktop business UI; server connection required
    │   └── mobile/src/               # Buddy Mobile (Android / Capacitor and phone browsers)
    ├── packages/
    │   ├── core/                     # Electron-independent business logic, storage, and task runtime
    │   ├── shared/                   # Shared domain models, IPC contracts, and pure utilities
    │   └── remote-protocol/          # E2EE framing & pairing for server ↔ computers/phones
    ├── services/
    │   ├── server/                   # Standalone Node backend, Docker Compose, and device management
    │   └── relay/                    # Zero-knowledge WebSocket relay (Docker self-hostable)
    ├── resources/
    │   ├── skills/                   # Bundled general skills (travel, contracts, meetings, media, privacy, etc.)
    │   └── skill-packs/              # Office processing & conversion skill packs (Word / Excel / PPT / PDF)
    ├── scripts/                      # Build and resource helpers
    ├── build/                        # Application icons and macOS entitlements
    ├── vedios/                       # Mascot source clips & README showcase screenshots
    └── package.json                  # Workspace scripts & dependencies
```

---

## Running from Source

If you want to run Buddy from source or contribute to the codebase:

### Prerequisites

- **Node.js**: `>= 22.19.0`
- **pnpm**: `10.x` (`packageManager` is set to `pnpm@10.15.0`)
- **Native C++ Build Toolchain** (only when running/testing the server Node backend locally; SQLite uses Node ABI, not a local Electron business backend):
  - **Windows**: Visual Studio Build Tools ("Desktop development with C++") & Python
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`)
  - **Linux**: `build-essential`, `python3`, `make`

### Clone & Launch

```bash
# 1. Clone the repository
git clone https://github.com/sheng96/OPC.git

# 2. Enter the application workspace
cd OPC/opc-platform

# 3. Install dependencies (the client does not require offline OCR models)
pnpm install

# 4. Deploy the server using services/server/README.md, then start the remote client
pnpm dev
```

### Useful Scripts (run inside `OPC/opc-platform/`)

```bash
pnpm dev           # Build and launch the only Buddy Remote client; server connection required
pnpm build         # Build Buddy Remote UI, native bridge, and desktop executor
pnpm start         # Launch the built Buddy Remote client
pnpm pack:mac      # Package unsigned macOS .app
pnpm dist:mac      # Package unsigned macOS dmg
pnpm dist:win      # Package Windows NSIS installer and portable ZIP
pnpm dist:win:portable # Package only the Windows portable ZIP
pnpm dist:linux    # Package Linux AppImage / deb / rpm
pnpm mobile:dev    # Start Buddy Mobile dev server
pnpm mobile:apk:android # Build Android APK
pnpm server:pack      # Build the standalone server archive
pnpm server:build     # Build the standalone server Node backend
pnpm server:mobile    # Build the /mobile/ static UI served by the server
pnpm typecheck     # Run tsc --noEmit across packages
pnpm lint          # Run ESLint across workspace (--max-warnings 0)
pnpm test          # Run Vitest unit tests
```

---

## Where Things Stand

Buddy is actively evolving. Default `dev/build/start/dist:win` commands now use the remote client, not the old electron-vite local backend:

- The server and core own chat, background tasks, model configuration, memory, channels, schedules, and deliverables. Computers and phones connect to that single workspace. Bring your own provider API key or authorized account; no free quota is included.
- Screenshots and examples are from earlier versions. Verify server health and pair each device as described in the deployment guide.

---

## What's Next

- [ ] Keep stripping away developer-only clutter in the UI so non-technical users see outcomes first
- [ ] Ship signed installers across Windows, macOS, and Linux so anyone can install with one click
- [ ] Add more everyday productivity templates and ready-to-use skill workflows
- [ ] Complete computer installation, server container deployment, and iOS/Android HTTPS browser hardware regression for the single remote mode
- [x] Add the root noncommercial license file ([`LICENSE`](./LICENSE), PolyForm-Noncommercial-1.0.0)

---

## Friendly Links

- **[LINUX DO](https://linux.do/)** — A sincere, friendly, united, and professional tech community. Much of Buddy's feedback and many suggestions came from LINUX DO — thank you to everyone in the community.

---

## Contributing & License

If you agree that AI assistants should adapt to ordinary people instead of expecting everyone to think like a programmer, issues, workflow ideas, and PRs are always welcome:

1. Fork the repository and create your branch
2. Run local checks inside `OPC/opc-platform/`:
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```
3. Open a Pull Request describing the scenario or improvement

**Docs & License**:
- Zero-knowledge mobile relay deployment guide: [`opc-platform/services/relay/README.md`](./opc-platform/services/relay/README.md).
- Licensed under the **[PolyForm Noncommercial License 1.0.0](./LICENSE)** ([`PolyForm-Noncommercial-1.0.0`](https://polyformproject.org/licenses/noncommercial/1.0.0)):
  - **Free for noncommercial use**: Personal use, research, learning, hobby projects, educational/public research institutions, and other noncommercial purposes are free to use, modify, and redistribute (provided the license text or URL and required notices are preserved).
  - **Commercial use requires authorization**: Commercial use, distribution, integration, or commercial service offerings are not covered by this license. Please open an issue or contact the maintainer for a separate commercial license ([`opc-platform/package.json`](./opc-platform/package.json) keeps `"private": true` to prevent accidental npm publishing).
