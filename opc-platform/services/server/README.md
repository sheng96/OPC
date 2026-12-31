# 在 VPS 或 NAS 部署 Buddy，连接电脑和手机

服务器上的 Node.js 服务独立运行对话、模型调用、任务和定时计划，使用单个 SQLite 工作区。远程电脑安装 Buddy Remote 后共享聊天、计划与产出库。电脑关机不影响服务器上的服务。

当前采用唯一的服务器运行模式。`packages/core` 是业务唯一源码，`services/server` 运行 Node 后端，`apps/remote-desktop` 使用原 `apps/renderer` React 桌面界面，`apps/mobile` 提供手机端。业务请求通过加密网络传输到服务器，对话、任务、模型配置、记忆、渠道和计划由同一后端持有。获准设备可访问同一份记录、提交任务、确认操作和删除产出，请只批准自己信任的设备。电脑本机桥提供窗口、外链、文件传输、本机浏览器及按需开启的桌面控制。桌面任务由服务器规划、已授权目标电脑执行，服务器无需安装桌面运行时或图形环境。详见 [Computer Use 恢复与分离部署](../../../docs/computer-use-remote.md)。旧本地业务后端、Electron OCR、桌宠及系统通知仍未提供，历史版本数据不会自动迁入服务器。

## 1. 在 Linux VPS 或 NAS 部署

使用支持 Docker Compose v2 的 Linux 服务器，通过本目录的 [`compose.yaml`](./compose.yaml) 部署。服务器上直接 `docker compose pull` 拉取自动构建的镜像即可，无需本地构建；只有修改了 `Dockerfile` 或需要手机网页版时才在本地 `--build`（首次本地构建需要下载 Node 镜像、npm 依赖并构建原生 SQLite 模块）。将 `Buddy-Server.zip` 上传到 VPS 或 NAS，解压后进入解压目录。默认 `BUDDY_IMAGE_TARGET=server` 仅运行后端，不提供 `/mobile/`。如果需要手机网页，请使用 `Buddy-Server-With-Mobile.zip` 或完整源码，并按第 3 节配置。两种部署都支持电脑和 Android App。使用源码时，从仓库的 `opc-platform` 目录开始。

```sh
cd services/server
cp .env.example .env
chmod 600 .env
openssl rand -hex 32
```

仅在第一次部署时复制模板。将命令输出的 64 位十六进制密钥填入 `.env` 的 `BUDDY_MASTER_KEY` 并另行备份。模型配置可以在桌面设置中完成；也可以同时填写 `BUDDY_BASE_URL`、`BUDDY_MODEL`、`BUDDY_API_KEY` 三项作为初始配置。服务需兼容 OpenAI Chat Completions、流式输出和工具调用。环境配置不会清空已有默认模型；若保持环境变量，它会在每次启动时更新对应的 `buddy-server` 提供商。容器内 localhost 指容器自身，不能用它访问运行容器的主机上的另一个模型服务。

### 通过 Tailscale 访问（推荐）

让 VPS 或 NAS、电脑和手机加入同一 Tailscale 网络，并允许该电脑访问服务器的 TCP 18790。Tailscale 运行在 VPS 或 NAS 主机，容器无需额外权限。在服务器主机上执行 `tailscale ip -4`，将下面的示例地址换成返回的 IPv4。`BUDDY_URLS` 留空时自动使用绑定地址。

```dotenv
BUDDY_BIND_IP=100.88.12.34
BUDDY_URLS=
```

### 通过局域网访问

```dotenv
BUDDY_BIND_IP=192.168.1.20
BUDDY_URLS=
```

如果服务器主机同时有这两个地址，且需要两种地址同时可用，可在 Compose 的 ports 下分别写两行 `"192.168.1.20:18790:18790"` 和 `"100.88.12.34:18790:18790"`，替换默认映射。在 `.env` 写 `BUDDY_URLS=http://192.168.1.20:18790,http://100.88.12.34:18790`。客户端优先使用手填地址，不可达时从服务器公布的地址中选择可用地址。已配对同一服务器时，可在「服务器连接」或手机重连页更换地址，无需重新配对。换成另一台服务器时需重新配对。默认模板的 127.0.0.1 仅适合在服务器主机本机测试。

仅限可信私网，避免公网端口转发。WebSocket RPC 使用应用层加密，初始配对和部分上传、下载依赖 HTTP 传输。普通局域网 HTTP 没有传输加密，敏感数据建议通过 Tailscale 或带有效证书的 HTTPS 访问。反向代理需支持 `/ws` 升级、`/api/` 和长连接。

### 通过代理访问外网（可选）

如果服务器需要通过代理访问外网，在 `.env` 中填写代理地址，`compose.yaml` 会把它同时传给镜像构建和 Buddy 运行环境：

```dotenv
HTTP_PROXY=http://192.168.1.10:7890
HTTPS_PROXY=http://192.168.1.10:7890
NO_PROXY=localhost,127.0.0.1,::1
```

把示例地址替换成实际代理地址。代理运行在同一台 NAS 的容器里时，不要填写 `127.0.0.1`（构建容器里的 `127.0.0.1` 指向构建容器自身），请填写 NAS 的局域网 IP，并确保代理允许局域网连接。

Docker 引擎拉取基础镜像 `node:22-bookworm` 和 `node:22-bookworm-slim` 也需要代理。Docker 23+ 可在 `/etc/docker/daemon.json` 中合并以下配置：

```json
{
  "proxies": {
    "http-proxy": "http://192.168.1.10:7890",
    "https-proxy": "http://192.168.1.10:7890",
    "no-proxy": "localhost,127.0.0.1"
  }
}
```

同时移除失效的 `registry-mirrors`（如 `docker.fnnas.com`），保存后执行 `sudo systemctl restart docker`。使用旧版 Docker 时，改为在 `/etc/systemd/system/docker.service.d/http-proxy.conf` 中为 `docker.service` 配置 `HTTP_PROXY`、`HTTPS_PROXY`、`NO_PROXY` 环境变量。

### Agent 在容器内安装依赖与访问宿主机

服务容器本身就是隔离边界。`compose.yaml` 以 `root` 运行 Buddy，设置 `OPC_SANDBOX=off` 并保留 Docker 默认能力，因此 Agent 可在容器内自行执行 `apt-get update && apt-get install -y ...`、`python3 -m venv` 后 `pip install ...` 或 `npm install -g ...`，不再需要从宿主机执行 `docker exec -u0` 补装依赖。这也关闭了 Buddy 自身的 bash 与文件路径内层沙箱，只保留 Docker 容器隔离；请勿把 Docker socket 或宿主机敏感目录挂载进该容器。

镜像已内置 `python3`（含 `python3-venv`）、系统根证书 `ca-certificates` 与 `tzdata`，因此容器内 Python 脚本可以直接跑 https 请求，`TZ=Asia/Shanghai` 对 Node 与 Python 同时生效；未装 `pip`，安装第三方包请先建虚拟环境（Debian 12 的系统 Python 默认拒绝直接 `pip install`）。

容器内安装的包会保留在容器可写层，普通 `docker compose restart` 不会丢失；执行 `docker compose up -d --build` 或重建容器后需要重新安装。需要长期固定在镜像中的依赖，请写入 `services/server/Dockerfile` 或维护自己的派生镜像。

`compose.yaml` 已添加 `host.docker.internal:host-gateway` 映射，Agent 可在容器内访问宿主机服务，例如 `curl http://host.docker.internal:8000/...`。在 Linux 上该地址指向容器网桥网关，宿主机服务需监听 `0.0.0.0`、对应网桥地址或由防火墙放行；仅监听 `127.0.0.1:8000` 的服务无法从容器直连（Docker Desktop 通常可以）。

### 拉取自动构建的镜像（推荐）

推送 `v*` 标签后，GitHub Actions（`.github/workflows/release-server-image.yml`）会自动构建 `server` 目标的多架构镜像（linux/amd64、linux/arm64）并推送到 GHCR，服务器上不再需要本地 `--build`。镜像标签为 `ghcr.io/sheng96/buddy-server:版本号` 与 `latest`（预发布版为 `prerelease`）；`compose.yaml` 已将该镜像设为默认 image，可用 `.env` 的 `BUDDY_IMAGE_TAG` 固定版本。

两种架构分别在原生机器上并行构建，使用同一份提交。发布流程先检查合并后的清单包含两种 Linux 架构，再更新版本标签和对应的滚动标签。GHCR 中的 `buildcache-stable-*` 和 `buildcache-prerelease-*` 仅用于跨版本复用构建缓存，请勿将它们填入 `BUDDY_IMAGE_TAG`。首次构建或缓存失效时会重新安装依赖并获取所需资源。仅修改应用版本号时可复用依赖安装层，修改业务源码时可复用独立的 OCR 模型层。

```sh
docker compose pull
docker compose up -d
```

GHCR 包默认私有，首次拉取若提示 `unauthorized`，请先执行 `docker login ghcr.io`（用户名 + 带 `read:packages` 权限的 GitHub PAT），或在 GitHub Packages 页面把 `buddy-server` 设为公开，之后免登录拉取。自动构建的镜像只包含后端，不含 `/mobile/` 手机网页版；需要手机网页或改过 `Dockerfile` 时，仍按第 3 节用本地 `docker compose up -d --build` 构建。

### 启动与验证

```sh
docker compose config --quiet
docker compose pull
docker compose up -d
docker compose ps
docker compose logs --tail 50 buddy
```

从客户端电脑访问 `http://服务器地址:18790/api/health`，确认返回 `ok: true`。根路径不提供电脑网页版；选装的手机静态界面在 `/mobile/`（浏览器访问必须使用有效 HTTPS，见第 3 节）。连接失败时检查端口映射、服务器防火墙、Tailscale 规则和两端是否使用同一组地址。

## 2. 连接电脑

1. 启动 Buddy Remote。Windows x64 可以使用 NSIS 安装包，安装后从开始菜单启动；也可以将 ZIP 便携版完整解压到普通用户目录（例如“下载”中的独立文件夹），运行其中的 `Buddy Remote.exe`。首次打开输入可区分的设备名称和上面配置的完整服务器地址。
2. 在服务器的 `services/server` 目录运行 `docker compose exec buddy node admin.mjs pair`，将 `manualCode` 填入客户端，60 秒内提交。
3. 在服务器运行 `docker compose exec buddy node admin.mjs list`，核对 `pendingPairings` 的设备名称与来源地址。只确认刚刚发起的设备。
4. 提交后 60 秒内运行 `docker compose exec buddy node admin.mjs approve REQUEST_ID desktop`，明确授予这台可信电脑配置管理权限。将 `REQUEST_ID` 替换为实际请求 ID。配对成功后再次启动客户端会自动重连。
5. 后续不再需要命令行：在这台已授权的电脑上打开「设置 → 服务器与设备」，点击「生成配对码」，把一次性配对码填到新电脑或手机；请求会实时出现在同一页面的「待批准的设备」中，点「同意（电脑权限）」或「同意（手机权限）」即可完成授权。已授权设备也在这里查看在线状态、切换电脑/手机权限或撤销授权。
6. 可以发一条消息验证共享记录，设置一个短期提醒后退出客户端，再打开检查执行结果。

第 2–4 步的命令行只在服务器还没有任何已授权电脑时（首次部署）需要；已授权电脑全部离线时也可用它们兜底。若使用图形化容器管理器的终端，在 `/app` 下直接执行 `node admin.mjs pair`、`node admin.mjs list`、`node admin.mjs approve REQUEST_ID desktop`、`node admin.mjs revoke DEVICE_ID`、`node admin.mjs setTier DEVICE_ID desktop`。`approve` 与 `setTier` 必须明确写出 `desktop` 或 `standard`，漏写会直接报错，不会静默授予权限；设备权限授错时用 `setTier` 改正即可，无需撤销重配。撤销授权不会自动发生在卸载客户端时。

### Windows 安装失败时使用 ZIP 便携版

在开发电脑的 `OPC/opc-platform` 目录执行 `pnpm dist:win:portable`，产物为 `release/remote-desktop/Buddy-版本号-win-x64.zip`。在“下载”等普通用户目录中新建文件夹，完整解压后直接运行其中的 `Buddy Remote.exe`，无需安装程序或管理员权限；不要只复制这个 EXE，旁边的 DLL、`resources` 和 `locales` 目录也必须保留。正常使用时配置与配对信息保存在当前 Windows 用户的 `%APPDATA%\Buddy Remote`，重新解压客户端不会自动清除这些信息。

如果 NSIS 提示无法写入 `uninstallerIcon.ico`，选择 Abort 停止这次安装，先用 ZIP 测试。该图标是安装器写入目标目录的首批文件之一，报错本身不能证明图标损坏；需要根据目录权限、已有进程占用及安全软件拦截记录判断原因。 在受限构建工作区生成的本地产物可能继承 Windows“低完整性”标签，导致安装器无法写入正常用户安装目录；这种情况下将安装包复制到“下载”等普通用户目录再运行。

## 3. 手机使用（Android / iPhone）

Android 可以安装从本分支构建的 Buddy Mobile APK，通过同一服务器地址和新生成的配对码接入。配对码在已授权电脑的「设置 → 服务器与设备」里点击「生成配对码」获得；手机提交后请求会出现在同一页面，在 60 秒内点「同意（手机权限）」即可（手机默认只开放对话、计划、任务及文件功能）。无法打开桌面端时仍可使用 `docker compose exec buddy node admin.mjs approve REQUEST_ID standard` 兜底。

如需手机网页，请在包含手机源码的部署包中将 `.env` 设置为 `BUDDY_IMAGE_TARGET=with-mobile`，再运行 `docker compose up -d --build`。iPhone 或不安装 APK 的安卓设备可打开 `https://服务器的HTTPS地址/mobile/`。浏览器必须使用有效 HTTPS，Web Crypto 和麦克风等能力在普通远程 HTTP 页面上不可用。使用 Tailscale Serve 时，先将 `BUDDY_BIND_IP` 改为 `127.0.0.1`，用服务器上的 Tailscale Serve 将 `http://127.0.0.1:18790` 代理为 tailnet 内的 HTTPS 地址（不要开启公网 Funnel），或者使用服务器主机自带的反向代理和可信证书。把这个 HTTPS 地址（不含 `/mobile/`）写入 `BUDDY_URLS` 并重新执行 `docker compose up -d`，同时允许 `/ws` WebSocket 转发；然后在手机浏览器中输入该 origin 和一次性配对码。例如使用 `tailscale serve --bg http://127.0.0.1:18790`，根据提示完成 HTTPS 配置。其他客户端也用输出的 HTTPS 地址，先验证 `/api/health` 返回正常。

手机浏览器的配置和配对密钥保存在该浏览器的数据中。清除站点数据或换浏览器需要重新配对。关闭网页后，后台任务仍由服务器执行；手机系统可能暂停浏览器连接，再次打开会重新连接。不会提供网页关闭后的原生推送通知。


## 4. 数据与更新

`buddy-data` 是 Docker 命名卷，挂载到容器的 `/data`；程序位于镜像内的 `/app`，无需挂载宿主机的 NAS 共享目录，也不要求把程序放到 NAS 文件夹中。单实例使用，避免多个进程同时指向同一工作区。备份时先 `docker compose stop buddy`，备份整个数据卷和对应的 `.env`，然后 `docker compose start buddy`。模型密钥和设备签名私钥在数据库中加密，聊天、产出和备份仍需妥善保护。不要更换已有卷的主密钥。不要运行 `docker compose down -v`，这会删除数据卷。更新时保持 Compose 项目名和数据卷不变，保留 `.env`，重新执行 `docker compose pull && docker compose up -d`（本地改过镜像则改用 `docker compose up -d --build`）。

## 5. 从完整源码构建客户端或测试

使用 Node.js 22.19+ 和 pnpm 10.15。在 `opc-platform` 下执行。

```sh
pnpm install --frozen-lockfile
pnpm server:pack  # 生成 release/Buddy-Server.zip
pnpm server:pack --with-mobile  # 生成 release/Buddy-Server-With-Mobile.zip
pnpm build
pnpm start
# 或开发时构建并启动同一客户端
pnpm dev
# Windows x64 安装包（在 Windows 上构建）
pnpm dist:win
# 配置 Android SDK 与 JDK 后构建 Android 版
pnpm mobile:apk:android
```

默认 `dev/build/start/dist:win` 都指向同一 Buddy Remote 客户端，不启动旧 electron-vite 本地业务后端。macOS/Linux 在目标系统分别使用 `pnpm dist:mac`、`pnpm dist:linux`；安装包输出到 `release/remote-desktop`。构建需要可下载 Electron 和打包工具。客户端启动后必须先连接服务器并获得 `desktop` 审批，不能离线启动业务。

本机测试服务器后端时可用 `npm rebuild better-sqlite3` 为 Node 构建 SQLite，再运行 `pnpm server:check`、`pnpm server:test` 和 `pnpm server:smoke`。测试使用临时目录、回环地址和模拟模型，覆盖配对审批、加密 RPC、附件上传、模型响应、重启重连、计划及历史恢复和设备撤销。SQLite 属于服务器 Node 后端，客户端不需要 Electron SQLite ABI 或离线 OCR 资源。

服务面向个人多设备共用同一工作区。主动上传的文件、启用本机能力后读取的界面内容与截图等会按任务需要发送到服务器，截图也可能发送给所配置的模型服务。各设备没有独立的数据空间。

## 6. 运行日志

服务端启动后会把 `console.warn` / `console.error` 以及自身运行信息写入数据卷的 `logs/server.log`，单文件 5 MB、保留 3 份（`server.log`、`server.log.1`、`server.log.2`），可用 `docker compose exec buddy tail -n 200 /data/logs/server.log` 查看，容器 stdout 只保留启动横幅与告警。日志级别通过 `.env` 的 `BUDDY_LOG_LEVEL` 调整：`debug`、`info`（默认，含本机能力路由、服务端无头浏览器启动等）、`warn`、`error` 或 `silent`。日志会自动脱敏常见的 `sk-` 密钥、`Bearer` 令牌与 `apiKey/token/secret/password` 字段。

Buddy Remote 桌面客户端把主进程告警、渲染进程 `console.warn/error` 与启动信息写到用户数据目录下的 `logs/desktop.log`（同样 5 MB × 3 份）：Linux 为 `~/.config/Buddy Remote/logs/`，macOS 为 `~/Library/Application Support/Buddy Remote/logs/`，Windows 为 `%APPDATA%\Buddy Remote\logs\`。任务步骤、模型调用与任务运行轨迹仍保存在 SQLite 的 `task_step`、`task_trace`、`ai_call` 等表，不在文本日志里。
