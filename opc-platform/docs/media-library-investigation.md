# 媒体产出库视频加载与封面问题调查

> 本文保留修复前的调查与复现记录，代码位置对应 8fbd836。后续实现与验收见 [修复记录](./media-library-fix.md)。

## 调查范围

- 检查基于本地 0.1.30、提交 8fbd836，覆盖电脑端、手机端、媒体传输和服务端媒体代理。
- 本次只调查、复现和记录，没有修改业务代码，也没有发布或部署。
- 未连接实际部署的服务器，未读取故障视频、线上日志或用户日常浏览器数据。下面区分已复现行为、代码确认行为和待核实因素。

## 结论

现有实现存在几处能够解释“偶尔一直加载”和“封面时有时无”的缺陷。优先解决加载状态、停滞恢复和封面获取方式，可以改善体验。

### 1. 播放器停滞不会触发现有恢复逻辑

**已在真实 Chrome 和现有加载 Hook 中复现。**

构造一个返回视频响应头、持续不返回正文的本地地址。约 5 秒后浏览器已经触发 stalled，加载 Hook 仍返回以下状态。

| 指标           | 观察结果           |
| -------------- | ------------------ |
| 播放器停滞事件 | 1 次               |
| 播放器错误事件 | 0 次               |
| 媒体地址登记   | 1 次，没有自动重试 |
| failed         | false              |
| loading        | false              |

当前 loading 仅表示有没有拿到地址。拿到地址以后，首帧加载、缓冲停滞和实际可播放状态没有纳入这一状态。

电脑预览只绑定 onError，没有 waiting、stalled 或首帧超时处理。手机端同样没有处理停滞事件。网络连接保持但没有数据时，浏览器可以持续等待，现有刷新链接和 Blob 回退也就没有机会执行。

相关位置为 [电脑端加载状态与重试](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/features/library/ui/DesktopMediaPreviewDialog.tsx#L207)、[电脑视频预览](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/features/library/ui/DesktopMediaPreviewDialog.tsx#L713) 和 [手机视频预览](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/mobile/src/shared/MobileMediaPreviewDialog.tsx#L267)。

### 2. 当前视频封面依赖完整视频地址和浏览器首帧

**已通过代码确认，并复现无并发限制的列表加载。**

两端列表都使用 video 元素配合 preload="metadata" 展示缩略内容，没有独立的封面图片，也没有首帧就绪判断。thumbnail 参数只是客户端选项，没有让服务端生成缩略图。

这使封面显示依赖视频地址可达、元数据和首帧能及时读取，以及当前设备支持视频编码。只请求元数据时，也缺少首帧显示的可靠保证。失败后列表退回播放图标，没有独立的封面重试。

电脑端测试列表包含 24 个视频时，同时发起 24 个登记请求，并挂载 24 个视频元素。没有按可见区域加载或限制并发。测试证明这种请求模式存在，尚未测量真实服务器上的拥塞和耗时。

**中继连接下没有视频封面是当前代码的确定行为。** 电脑传输层对这类缩略请求直接返回失败，手机列表则直接关闭视频自动加载。这是在避免为了封面下载整个视频，但目前缺少可通过中继获取的小图替代。

相关位置为 [电脑媒体列表](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/features/library/ui/LibraryView.tsx#L277)、[电脑中继缩略请求](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/remote/desktopRpcTransport.ts#L130) 和 [手机媒体列表](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/mobile/src/pages/MobileLibraryPage.tsx#L278)。

### 3. 缓存过期后，已挂载组件仍可能持有旧地址

**已在真实 Chrome 中使用模拟时钟复现。**

预置缓存后挂载现有电脑端 Hook，将客户端时钟推进 16 分钟，再触发组件更新。缓存已经失效，组件仍保留旧地址，没有重新登记。

当前电脑和手机的签名地址缓存都是 12 分钟，服务端地址有效期是 15 分钟。此前修复已经调整了缓存期限，这部分仍然存在于当前版本。剩余问题发生在组件自身的地址状态中，缓存失效没有同步清理或刷新该状态。

这会影响长时间打开的预览、暂停后继续播放和后续分段读取。列表缩略图发生错误时也不会自动续期。新打开的预览在缓存已失效后仍可以重新登记，不能把所有首次点击故障都归因于这一项。

相关位置为 [电脑端缓存读取与组件地址](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/features/library/ui/DesktopMediaPreviewDialog.tsx#L128)、[电脑缓存期限](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/features/chat/lib/renderCache.ts#L56) 和 [服务端有效期](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/packages/core/src/remote/remoteGatewayServer.ts#L116)。

### 4. 中继播放需要先下载完整视频，等待过程没有进度

**已通过代码与现有分段读取测试确认。**

中继和部分直连失败回退使用串行分段读取。每段 512 KiB，所有分段拼成 Blob 后才提供给播放器。按当前大小计算，100 MiB 文件需要 200 次串行读取。

每个分段有 35 秒超时，但整个文件缺少统一的总时限和下载进度。视频最大允许 200 MiB。大文件或高延迟中继可能长时间停留在“正在加载媒体”，用户看不到已下载字节、剩余工作或当前连接方式。这里没有实际测试公网中继带宽，不能给出具体等待秒数。

相关位置为 [分段大小](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/packages/shared/src/mediaFormats.ts#L3)、[完整 Blob 组装](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/mobile/src/transport/readMediaBlob.ts#L15) 和 [电脑端回退选择](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/apps/renderer/src/remote/desktopRpcTransport.ts#L130)。

### 5. 服务端远程媒体代理缺少正文读取超时

**已通过受控测试复现。**

远程 URL 媒体代理设置了 15 秒响应头超时，收到响应头后会清除此计时器。随后流式读取正文没有空闲超时。RPC 回退读取正文也没有独立的总时限。

模拟上游已返回响应头、正文持续无数据，推进测试时钟 60 秒后，服务端读取仍未完成，上游请求也没有被中止。客户端单次 RPC 超时可以让客户端收到失败，但不会自动结束这段服务端读取。

此项针对远程 URL 来源，不能直接套用到服务器本地磁盘上的视频文件。

相关位置为 [响应头计时器](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/packages/core/src/chat/mediaProtocol.ts#L38) 和 [RPC 正文读取](https://github.com/sheng96/OPC/blob/8fbd836/opc-platform/packages/core/src/chat/mediaProtocol.ts#L257)。

## 尚未核实的因素

- 未拿到发生故障的原始视频，因此尚未确认具体编码、文件完整性、大小和 MP4 元数据位置。当前仅按扩展名确定媒体类型，没有编码探测或播放转码。
- 未核对实际部署版本、连接方式、反向代理配置和故障时请求状态，无法认定以上哪一项触发了用户遇到的每次故障。
- 手机端的相关行为经过代码检查和现有测试，未进行 Android 真机播放验收。

## 建议落地顺序

### 第一阶段，消除无反馈的等待

1. 将地址获取、首帧加载、缓冲、播放和失败分开管理。处理停滞、无进度超时和有上限的刷新、回退重试。
2. 失败时展示可理解的原因和重试、下载操作。中继下载显示进度、文件大小，并允许取消。
3. 为远程媒体正文加入空闲超时和整体读取上限，正确取消上游请求。客户端关闭或切换预览时同步终止读取。
4. 刷新已过期或连接变更后的媒体地址，同时更新组件状态。缩略图失败允许重新获取。

### 第二阶段，使封面独立且稳定

1. 在 core 增加按需生成、复用的视频封面与元数据，服务端负责读取视频并提取代表帧。电脑和手机只展示小图。
2. 封面通过现有授权媒体通道提供，直连和中继都能获取，保持现有访问控制。
3. 按文件内容或版本标识缓存封面。删除产出时清理关联缓存。
4. 列表仅加载可见区域附近的封面，限制并发，并提供生成中、失败和不支持格式的明确占位。

现有服务端镜像已经包含 FFmpeg，可作为封面提取基础。本地开发和其他部署方式仍需探测工具可用性，缺失时保留占位与播放入口。

### 第三阶段，优化大视频体验

1. 直连继续使用按范围读取的视频播放。
2. 中继近期先完善完整文件读取的进度、取消、总时限和缓存复用，避免重复下载。
3. 后续单独评估中继按需读取与播放，以及不支持编码的可选转码。应先测量首帧时间、内存与带宽，再确定实现方式。

业务能力继续放在 packages/core，Node 后端负责服务接线，电脑与手机保持远程客户端职责。

## 验证记录

- 现有相关测试通过 6 个文件、42 项，覆盖媒体协议、网关、电脑传输、Blob 分段组装和两端静态页面。
- 新增的临时诊断测试通过 1 项，确认服务端远程媒体正文等待 60 秒仍无超时。测试使用模拟上游与测试时钟。
- 独立真实 Chrome 测试复现了 24 个视频并发登记、播放器停滞没有进入恢复，以及模拟过期后组件仍保留旧地址。
- 原始观察值保存在 [诊断数据](./verification/media-library-research.json)。
- 以上没有覆盖线上服务器、用户故障视频、公网中继性能或 Android 真机。测试通过也不能作为这些播放场景已经正常的证据。
