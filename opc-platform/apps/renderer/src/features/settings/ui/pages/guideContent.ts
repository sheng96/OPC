import type { SettingsPageId } from '../../model/settingsPages';

export type GuideCategory = 'quickstart' | 'essentials' | 'workflow' | 'integrations' | 'operations';
export type GuideBadge = 'core' | 'optional' | 'builtin';
export type GuideTargetRoute = `/settings?page=${SettingsPageId}` | '/chat' | '/schedules';

export interface GuideTargetLink {
  label: string;
  to: GuideTargetRoute;
}

export interface GuideQuickStep {
  id: string;
  title: string;
  detail: string;
  target: GuideTargetLink;
}

export interface GuideCapability {
  name: string;
  tag?: string;
  detail: string;
}

export interface GuideStep {
  title: string;
  detail: string;
}

export interface GuideItem {
  id: string;
  category: GuideCategory;
  badge: GuideBadge;
  title: string;
  shortDesc: string;
  summary: string;
  supports: readonly GuideCapability[];
  howToSteps: readonly GuideStep[];
  tips?: readonly string[];
  faqIds?: readonly string[];
  keywords: readonly string[];
  targets: readonly GuideTargetLink[];
}

export interface GuideFaq {
  id: string;
  question: string;
  cause: string;
  steps: readonly string[];
  keywords: readonly string[];
  targets?: readonly GuideTargetLink[];
}

export interface GuideLocaleContent {
  principles: readonly { id: string; title: string; detail: string }[];
  quickSteps: readonly GuideQuickStep[];
  items: readonly GuideItem[];
  faqs: readonly GuideFaq[];
}

const ZH_CONTENT: GuideLocaleContent = {
  principles: [
    {
      id: 'single-thread',
      title: '单主对话 · 后台并行',
      detail: '日常提问与定时结果统一汇入主对话，复杂任务静默在后台推进。',
    },
    {
      id: 'critical-interrupts',
      title: '仅关键节点弹窗确认',
      detail: '日常查写直接完成，只在敏感命令、外发消息或扫码登录时介入。',
    },
    {
      id: 'artifact-first',
      title: '成品优先 · 应用内直看',
      detail: 'Word、Excel、PPT、PDF 与图片均以卡片交付，点开即可预览导出。',
    },
  ],
  quickSteps: [
    {
      id: 'step-profile',
      title: '定好个人称呼与回复风格',
      detail: '填好称呼、助手名字与语气详略，长期生效，无需每次重复说明。',
      target: { label: '个人偏好', to: '/settings?page=company' },
    },
    {
      id: 'step-model',
      title: '填入模型 Key 并设默认 LLM',
      detail: '接入聚合网关 Wordless 或官方服务商，启用并设至少 1 个默认对话模型。',
      target: { label: 'LLM 模型', to: '/settings?page=llm' },
    },
    {
      id: 'step-search',
      title: '开启联网搜索与本地城市',
      detail: '按向导领 Exa / Tavily / Firecrawl 免费 Key 并一键测通，设定常用天气城市。',
      target: { label: '联网与工具', to: '/settings?page=assistantTools' },
    },
    {
      id: 'step-connect',
      title: '连接其他设备',
      detail: '用同一服务器地址，为每台电脑和手机分别生成配对码并批准。',
      target: { label: '服务器连接', to: '/settings?page=remote' },
    },
    {
      id: 'step-start',
      title: '发起首次对话或定时任务',
      detail: '把文件或需求拖进对话，或设一条每天/每周自动发送的简报计划。',
      target: { label: '前往对话', to: '/chat' },
    },
  ],
  items: [
    {
      id: 'core-workflow',
      category: 'quickstart',
      badge: 'builtin',
      title: '日常对话、附件与文档预览',
      shortDesc: '派活方式、拖拽文件、语音交互与成品预览',
      summary: '在单一主对话中用自然语言协作，同时内置文档渲染引擎即时预览多种办公成果。',
      supports: [
        {
          name: '主输入框操作',
          tag: 'Enter / Esc / ↑↓',
          detail: 'Enter 发送、Shift+Enter 换行，生成中按 Esc 停止，光标在开头时按 ↑↓ 翻阅历史。',
        },
        {
          name: '附件、截图与语音',
          tag: 'ASR / TTS',
          detail: '支持直接拖拽本地文件进对话框；配好语音模型后支持麦克风录音输入与消息朗读。',
        },
        {
          name: '内置成品预览',
          tag: 'Office / PDF / HTML',
          detail: '应用内直看 Word、Excel、PPT、PDF、Markdown、HTML 沙箱与图片，也可调用系统默认应用打开。',
        },
        {
          name: '全历史检索',
          tag: 'Mod+K / Mod+F',
          detail: '随时按关键词与角色快速召回过往所有对话与执行产出的记录。',
        },
      ],
      howToSteps: [
        {
          title: '清晰描述预期结果',
          detail: '直接写明“给谁看、输出什么格式、关注哪些重点”，不写技术指令也能稳定交付。',
        },
        {
          title: '多话题切换不丢失',
          detail: '需要新线程时按 Mod+Shift+N 开新对话，旧对话始终保留在历史列表中。',
        },
        {
          title: '在消息流中直接拍板',
          detail: '触发高风险操作或需要扫码时，消息流会弹出确认卡，放行或接管后任务自动继续。',
        },
      ],
      tips: ['遇到复杂长任务可同时切换对话继续别的事，后台完成后主界面会自动送达结果。'],
      keywords: ['对话', 'chat', '预览', 'word', 'excel', 'ppt', 'pdf', '附件', '语音', '搜索', '审批'],
      targets: [{ label: '打开对话页', to: '/chat' }],
    },
    {
      id: 'server-connection',
      category: 'quickstart',
      badge: 'builtin',
      title: '服务器连接',
      shortDesc: '电脑和手机共用同一工作区',
      summary: '所有设备连接同一台 VPS 或 NAS，服务器负责保存会话和执行任务。',
      supports: [{ name: 'Tailscale / LAN', detail: '每台设备可单独选择可访问的地址。' }],
      howToSteps: [{ title: '配对', detail: '输入服务器地址和六位码。在服务器上核对设备名称，电脑批准为 desktop，手机使用默认权限。' }],
      keywords: ['tailscale', 'lan', '服务器连接'],
      faqIds: ['faq-server-running', 'faq-address'],
      targets: [{ label: '服务器连接', to: '/settings?page=remote' }],
    },
    {
      id: 'schedules-automation',
      category: 'quickstart',
      badge: 'builtin',
      title: '定时计划与周期巡检',
      shortDesc: '支持按时区设每日简报、周复盘与单次提醒',
      summary: '按指定频率与时区自动唤醒助手完成巡检或汇报，并把结论送回主对话。',
      supports: [
        {
          name: '5 种执行频率',
          tag: 'Cron / IANA TZ',
          detail: '支持仅一次、每天、工作日（周一至周五）、每周指定日及每月指定日期（1–31）。',
        },
        {
          name: '4 套开箱模板',
          tag: 'Quick Templates',
          detail: '内置每日晨报、工作日收尾、每周复盘与单次提醒模板，一点即可微调启用。',
        },
        {
          name: '休眠补偿合并',
          tag: 'Smart Coalesce',
          detail: '支持暂停/恢复与运行日志过滤；电脑合盖错过多次触发时只补跑一次，不连环轰炸。',
        },
      ],
      howToSteps: [
        {
          title: '模板快速创建',
          detail: '打开左侧「定时计划」点击右上角新建，选预设模板后核对「预计下次触发」保存。',
        },
        {
          title: '在对话中一句话创建',
          detail: '也可直接在聊天框对助手说“每周五下午 5 点帮我汇整这周进展”，由助手自动配置好计划。',
        },
      ],
      keywords: ['定时', 'schedule', 'cron', '提醒', '晨报', '周报', '巡检', '模板'],
      targets: [{ label: '定时计划', to: '/schedules' }],
    },
    {
      id: 'models-config',
      category: 'essentials',
      badge: 'core',
      title: '模型接入中心',
      shortDesc: '配置 LLM、生图、生视频、语音与分类器模型',
      summary: '各类模型可独立选择，API Key 由服务器加密保存。',
      supports: [
        {
          name: 'Wordless 默认聚合网关',
          tag: 'One-Key Gateway',
          detail: '默认端点 https://newapi.20250230.xyz/v1，填入 1 个 Key 即可驱动 LLM、Image（GPT Image 2/2.5/2.6、Gemini 3+）与 Decision，并支持一键拉取列表。',
        },
        {
          name: '对话推理模型（LLM）',
          tag: '40+ Providers',
          detail: '支持内置官方服务商、自定义 OpenAI/Anthropic 兼容端点、OAuth 登录、思考强度调节与阶梯单价覆写。',
        },
        {
          name: '图像与视频（Image / Video）',
          tag: 'Multimodal',
          detail: 'Image 覆盖 OpenAI / Gemini / Seedream / Qwen；Video 支持 Seedance、可灵 Kling（AK:SK 自动签 JWT）、MiniMax、Veo 与 fal。',
        },
        {
          name: '语音与分类（Voice / Decision）',
          tag: 'ASR · TTS · Classifier',
          detail: 'Voice 分设识别与朗读模型；Decision 负责低开销的事件预筛与进度监督。',
        },
      ],
      howToSteps: [
        {
          title: '启用主对话模型（必配）',
          detail: '前往「LLM」，选中左栏服务商填入 API Key 保存，打开至少 1 个模型开关并「设为默认」。',
        },
        {
          title: '补全价格元数据（推荐）',
          detail: '在模型条目点一次「用官方价格」或填单价，确保 Usage 用量页面统计精准成本。',
        },
        {
          title: '按需开启其余模态',
          detail: '需要画图、做视频或语音时，进入 Image / Video / Voice 页填写对应 Key 并选定默认模型。',
        },
      ],
      tips: ['遇到中转站自定义模型名未列在目录时，可使用列表底部的「+ 自定义模型」手动添加。'],
      faqIds: ['faq-model-error'],
      keywords: ['模型', 'llm', 'wordless', 'api key', 'base url', 'image', 'video', 'voice', 'decision', 'oauth', '思考强度', '官方价格', '拉取模型'],
      targets: [
        { label: 'LLM', to: '/settings?page=llm' },
        { label: 'Image', to: '/settings?page=image' },
        { label: 'Video', to: '/settings?page=video' },
        { label: 'Voice', to: '/settings?page=voice' },
        { label: 'Decision', to: '/settings?page=decision' },
      ],
    },
    {
      id: 'personal-prefs',
      category: 'essentials',
      badge: 'core',
      title: '个人偏好与回复风格',
      shortDesc: '定义你的称呼、头像、助手称呼及默认语气详略',
      summary: '个人偏好直接作用于主窗标题栏名片与系统提示词，避免每轮对话重复背景要求。',
      supports: [
        {
          name: '身份名片与头像',
          tag: 'Workspace ID',
          detail: '设置工作台名称、对你的称呼、自定义本地头像（≤500 KB）及助手名称（默认 Buddy）。',
        },
        {
          name: '语气与篇幅预设',
          tag: 'Style',
          detail: '可分别设定沟通语气（友好/平衡/专业）与默认详略（简洁/适中/详细）。',
        },
        {
          name: '自定义长期补充规则',
          tag: '≤500 字',
          detail: '输入常驻输出约定（如“结论先行，代码附可直接运行的示例”），每轮对话默认生效。',
        },
      ],
      howToSteps: [
        {
          title: '设置称呼与风格预设',
          detail: '打开「个人偏好」，按工作习惯挑好语气与篇幅，在补充框写入固定输出格式即可。',
        },
      ],
      keywords: ['偏好', '称呼', '头像', '语气', '详略', '指令', 'company', '个人偏好'],
      targets: [{ label: '个人偏好', to: '/settings?page=company' }],
    },
    {
      id: 'appearance',
      category: 'essentials',
      badge: 'optional',
      title: '外观与语言',
      shortDesc: '切换主题、字号和语言',
      summary: '可按阅读习惯调整界面。',
      supports: [{ name: '主题', detail: '在深色与浅色之间切换。' }],
      howToSteps: [{ title: '调整外观', detail: '打开外观与语言设置，选择字号与界面语言。' }],
      keywords: ['字号', '主题'],
      targets: [
        { label: '外观与语言', to: '/settings?page=appearance' },
        { label: '桌面通知', to: '/settings?page=notifications' },
        { label: '快捷键', to: '/settings?page=shortcuts' },
      ],
    },
    {
      id: 'billing-usage',
      category: 'essentials',
      badge: 'optional',
      title: '计费口径与 Usage 用量分析',
      shortDesc: '配置汇率展示，多维核对各模型与执行体开销',
      summary: '内部账本始终以美元不可篡改记录，让你清晰掌握每日 Token 趋势并支持导出对账。',
      supports: [
        {
          name: '计价优先级策略',
          tag: 'Billing Policy',
          detail: '支持「服务商返回优先（缺省用本地单价）」「只用本地配置单价」「只认服务商账单」。',
        },
        {
          name: '展示币种与参考汇率',
          tag: 'USD / CNY',
          detail: '所有开销曲线可随时按人民币或美元折算显示，并允许自定义预算汇率。',
        },
        {
          name: '多维过滤与 CSV 导出',
          tag: 'Analytics',
          detail: '按时间、模型、能力类型、Router/Worker 归因与调用状态细粒度下钻，支持导出 CSV 明细。',
        },
      ],
      howToSteps: [
        {
          title: '绑定准确模型单价',
          detail: '先确保主力模型已写入官方单价，避免消费统计记作「未计价」。',
        },
        {
          title: '盘点阶段消耗',
          detail: '切到「Usage 用量」即可对比 Router 调度层与后台执行体的占比变化，排查异常突增。',
        },
      ],
      keywords: ['计费', '汇率', '人民币', '美元', 'usage', '用量', 'token', 'csv', '花费', '费用'],
      targets: [
        { label: '计费设置', to: '/settings?page=billing' },
        { label: 'Usage 用量', to: '/settings?page=usage' },
      ],
    },
    {
      id: 'event-triage',
      category: 'workflow',
      badge: 'optional',
      title: '事件调度与双模型分层',
      shortDesc: '外部事件前置降噪，用小模型调度+大模型执行',
      summary: '针对外部群聊、目录变更与 GitHub 推送设置前置规则和轻量分类过滤，既更快又省钱。',
      supports: [
        {
          name: '零 Token 规则拦截',
          tag: 'Zero Cost',
          detail: '直接过滤空白无效信号、重复回显，或按来源开关（群聊/文件夹/日历/GitHub）放行。',
        },
        {
          name: 'Decision 语义预筛',
          tag: 'Threshold 0.5–0.9',
          detail: '启用后先由分类器判定是否值得唤醒主助手；若预筛出错则自动兜底放行，防漏单。',
        },
        {
          name: 'Router 专用快模型',
          tag: 'Tiered Model',
          detail: '为主调度会话单独指定高性价比快速模型（留空则跟随默认 LLM），重活再交旗舰执行体。',
        },
      ],
      howToSteps: [
        {
          title: '配置分层协作（省费推荐）',
          detail: '进入「事件调度」，在底部「助手会话模型」选定快模型，即可让主对话秒回而执行保持高水准。',
        },
      ],
      keywords: ['调度', 'triage', 'router', '分类', '预筛', '过滤', 'github', '成本'],
      targets: [
        { label: '事件调度', to: '/settings?page=triage' },
        { label: 'Decision 模型', to: '/settings?page=decision' },
      ],
    },
    {
      id: 'memory-rules',
      category: 'workflow',
      badge: 'optional',
      title: '长期记忆、铁律与自动记忆巩固',
      shortDesc: '沉淀个人资料、强制规范与对话自动总结',
      summary: '记忆库以 Markdown 保存在服务器工作区，供已配对设备共用。',
      supports: [
        {
          name: '4 类结构化记忆文件',
          tag: 'USER / RULES / PLAYBOOK',
          detail: '区分个人画像（USER）、全局强制铁律（RULES 最多 20 条）、流程经验（PLAYBOOK）与专题文档。',
        },
        {
          name: '工作台持久规矩',
          tag: 'workspaceRules',
          detail: '按「主题 + 正文」管理长期规范，同主题覆盖更新并在后台执行时强注入。',
        },
        {
          name: '自动记忆巩固与溯源',
          tag: 'Auto-Consolidation',
          detail: '达到 8 条新对话、空闲 10 分钟、触发返工纠偏或压缩前会自动整理写入，支持人工手动触发与变更回溯。',
        },
      ],
      howToSteps: [
        {
          title: '录入不可违背的红线',
          detail: '前往「它记得什么」进入 RULES 标签页添加条目（如“报告固定用中文且附来源”），助手与执行体均强制遵守。',
        },
        {
          title: '手动立刻沉淀结论',
          detail: '重要对话结束后可在「记忆巩固」页点立即整理，把经验立即写进知识库。',
        },
      ],
      keywords: ['记忆', 'memory', 'rules', '铁律', 'playbook', '规矩', '巩固', 'consolidation', '总结'],
      targets: [
        { label: '它记得什么', to: '/settings?page=memory' },
        { label: '工作台的规矩', to: '/settings?page=workspaceRules' },
        { label: '记忆巩固', to: '/settings?page=consolidation' },
      ],
    },
    {
      id: 'skills-ecosystem',
      category: 'integrations',
      badge: 'optional',
      title: '内置技能与对话装技能（Skill）',
      shortDesc: '一键启用的办公套件，支持自然语言安装与自建技能',
      summary: 'Skills 是模块化工作流指令集，助手仅按需加载全文，既让能力可无限扩展又节省上下文费用。',
      supports: [
        {
          name: '内置办公交付套件',
          tag: 'Office / PDF',
          detail: '包含 Word、Excel、PPT、PDF 等离线专业制作与排版技能，可一键全部启用或更新环境。',
        },
        {
          name: 'skill-installer（装新技能）',
          tag: 'GitHub / skills.sh',
          detail: '开启后在对话里直接让助手从 GitHub、skills.sh 或本地压缩包检索、验证并安装外部技能。',
        },
        {
          name: 'skill-creator（沉淀新技能）',
          tag: 'Self-Authoring',
          detail: '把一次满意的对话工作流自动提取并写为合规的 SKILL.md，以后稳定按 SOP 复用。',
        },
      ],
      howToSteps: [
        {
          title: '一键激活常用技能',
          detail: '前往「技能与工具 → 技能」点一次「全部开启」即可完成办公组件与核心高级技能激活。',
        },
        {
          title: '让助手自己装技能',
          detail: '保持 skill-installer 开启，在聊天区输入“帮我从 skills.sh/GitHub 装一个 xxx 技能”即可全自动落盘启用。',
        },
      ],
      faqIds: ['faq-install-skill'],
      keywords: ['技能', 'skill', 'office', 'word', 'excel', 'ppt', 'pdf', 'skill-creator', 'skill-installer', 'github', 'skills.sh', '自定义技能'],
      targets: [{ label: '技能管理', to: '/settings?page=capabilitiesSkills' }],
    },
    {
      id: 'mcp-extensions',
      category: 'integrations',
      badge: 'optional',
      title: '官方连接器、MCP 服务与服务器扩展',
      shortDesc: 'OAuth 2.1 一键授权生活/效率服务、标准 MCP 与服务器扩展',
      summary: '内置官方合规连接器目录（支持滴答清单、飞常准、Notion、Canva 等一键 OAuth，以及高德/麦当劳/滴滴等官方加密 Key 接入），并完整兼容标准 Streamable HTTP / stdio MCP。',
      supports: [
        {
          name: '官方 OAuth 2.1 一键连接器',
          tag: 'DCR · PKCE',
          detail: '由服务器管理连接器凭据和授权状态。',
        },
        {
          name: '标准 MCP 协议与加密凭据库',
          tag: 'Streamable HTTP / stdio',
          detail: '支持按需延迟加载（deferred）、自定义 Headers/Env、高级 OAuth 参数、mcp.json 一键导入，敏感 Key 加密存在独立文件绝不明文落盘。',
        },
        {
          name: '高风险审批与交易护栏',
          tag: 'Approval Gate',
          detail: '自动识别破坏性/外部写入工具并对点餐、叫车等消费动作启用兜底人工确认，支持按单工具细粒度配置。',
        },
        {
          name: '服务器扩展（Extensions）',
          tag: '~/.pi/extensions',
          detail: '自动扫描服务器及工程目录 .pi/extensions 插件（启用前需显式信任确认），并展示完整内置工具目录。',
        },
      ],
      howToSteps: [
        {
          title: '从官方目录一键授权或配置 Key',
          detail: '打开「MCP」页面，在官方目录中点击「连接并授权」于浏览器完成个人账号授权，或为高德/麦当劳/滴滴填入个人官方 Key 并测通。',
        },
        {
          title: '自定义接入标准 MCP 服务',
          detail: '点右上角「自定义 MCP」，可通过表单或直接粘贴标准 mcpServers JSON 导入任意 Streamable HTTP / stdio 服务。',
        },
      ],
      keywords: ['mcp', 'oauth', 'dcr', 'stdio', 'http', '高德', '滴答清单', '飞常准', '麦当劳', '滴滴', 'notion', '扩展', 'extension', 'deferred'],
      targets: [
        { label: 'MCP 服务', to: '/settings?page=mcp' },
        { label: '扩展与工具目录', to: '/settings?page=capabilitiesExtensions' },
      ],
    },
    {
      id: 'channels-im-github',
      category: 'integrations',
      badge: 'optional',
      title: '外部应用渠道（6 大 IM + GitHub）',
      shortDesc: '通过飞书、钉钉、Slack、企微、Telegram、QQ 机器人与 GitHub 联动',
      summary: '所有 IM 均采用官方主动长连接协议，免除公网 IP 与域名备案即可在手机随地交办任务。',
      supports: [
        {
          name: '6 大即时通讯软件',
          tag: 'WebSocket / Stream / Poll',
          detail: '支持飞书/Lark、钉钉、Slack（附 Manifest YAML 模板）、企业微信、Telegram 与官方 QQ 机器人（单聊与群 @），内置 4 步开卡教程与测试。',
        },
        {
          name: '白名单配对与桌面镜像',
          tag: 'Pairing Guard',
          detail: '外来私聊与群聊需经配对放行才响应，支持将外部交互实时镜像至主桌面窗口续接。',
        },
        {
          name: 'GitHub 研发助理模式',
          tag: 'ETag 304 + Tools',
          detail: '双 Token 与 /buddy 防循环唤醒词保护，免费轮询 Issue/PR 动态并赋予读写 Diff、CI 状态及 Review 能力。',
        },
        {
          name: '手机直连服务器',
          tag: 'Tailscale / LAN',
          detail: '手机通过地址和配对码连接，电脑可关机。',
        },
      ],
      howToSteps: [
        {
          title: '按平台向导领凭证',
          detail: '点击对应渠道页顶部折叠教程，按步填写 AppID / Secret / Token 等。',
        },
        {
          title: '先测通再开启开关',
          detail: '先测试机器人身份，然后开启渠道。由服务器保持连接。',
        },
      ],
      tips: ['企业微信同一 BotID 仅能维持 1 路长连接；访问 Slack / Telegram 受限时系统会自动使用「网络与代理」通道。'],
      faqIds: ['faq-channels-public-ip'],
      keywords: ['飞书', 'feishu', 'lark', '钉钉', 'dingtalk', 'slack', '企业微信', 'wecom', 'telegram', 'qq', 'github', 'android', 'tailscale'],
      targets: [
        { label: '服务器连接', to: '/settings?page=remote' },
        { label: '飞书', to: '/settings?page=channelFeishu' },
        { label: '钉钉', to: '/settings?page=channelDingtalk' },
        { label: 'Slack', to: '/settings?page=channelSlack' },
        { label: '企业微信', to: '/settings?page=channelWecom' },
        { label: 'Telegram', to: '/settings?page=channelTelegram' },
        { label: 'QQ 机器人', to: '/settings?page=channelQQ' },
        { label: 'GitHub', to: '/settings?page=channelGitHub' },
      ],
    },
    {
      id: 'web-tools',
      category: 'operations',
      badge: 'optional',
      title: '联网搜索与天气',
      shortDesc: '设置搜索服务和常用城市',
      summary: '由服务器访问搜索服务并查询天气。',
      supports: [{ name: '搜索服务', detail: 'Exa / Tavily / Firecrawl' }],
      howToSteps: [{ title: '测试连接', detail: '在联网与工具中填写服务密钥，测试后选择默认服务并设置城市。' }],
      keywords: ['天气', '搜索'],
      targets: [{ label: '联网与工具', to: '/settings?page=assistantTools' }],
    },
    {
      id: 'network-proxy',
      category: 'operations',
      badge: 'optional',
      title: '网络与代理配置',
      shortDesc: '一次配置统一覆盖模型接口、浏览器、渠道及工作区子进程',
      summary: '打通模型 API、Telegram/Slack 与命令行脚本的统一出口链路，提供不落盘真实 IP 验证。',
      supports: [
        {
          name: '3 档代理模式',
          tag: 'System / Direct / Manual',
          detail: '自由选择跟随系统代理、直连（绕开环境变量干扰）或手动代理，全链路同步生效。',
        },
        {
          name: '协议认证与忽略名单',
          tag: 'HTTP / HTTPS / SOCKS5',
          detail: '完整支持加密保存代理账密与内部免代理域名白名单（如 *.corp.internal）。',
        },
        {
          name: '真链路连通测试',
          tag: 'IP Probe',
          detail: '点击开始测试即可探测代理端口并经由代理检查远端出口连通，立即确认配置是否有效。',
        },
      ],
      howToSteps: [
        {
          title: '选定模式并测通保存',
          detail: '进入「网络与代理」，若使用自定端口切「手动代理」填入类型/端口后点击测试，通过即保存。',
        },
      ],
      keywords: ['网络', '代理', 'proxy', 'socks5', 'http', '直连', '测试连接', '超时', 'fetch failed'],
      targets: [{ label: '网络与代理', to: '/settings?page=network' }],
    },
    {
      id: 'runtime-compaction',
      category: 'operations',
      badge: 'optional',
      title: '服务器运行环境与上下文压缩',
      shortDesc: '设置解释器、命令权限和会话压缩',
      summary: '脚本由后端运行，使用容器内的解释器路径。',
      supports: [
        {
          name: 'Node / Python 解释器',
          tag: 'venv · uv · conda',
          detail: '填写服务器可执行文件路径，检查通过后启用。',
        },
        {
          name: '文字识别（OCR）',
          tag: 'PP-OCRv5',
          detail: '随服务端分发的 PP-OCRv5 模型，把图片里的文字读给模型，可开关并设置输出粒度。',
        },
        {
          name: '终端沙箱权限',
          tag: 'Shell Policy',
          detail: '服务器按策略请求审批。',
        },
        {
          name: '智能上下文压缩',
          tag: 'Router 272K Cap',
          detail: '接近阈值时自动总结早先消息：Worker 贴合模型窗留白，Router 上限 272K 受控防阶梯高费。',
        },
      ],
      howToSteps: [
        {
          title: '关联 Python 虚拟环境',
          detail: '跑复杂数据分析时前往「环境与权限 → Python」添加对应虚拟环境路径并「设为当前」。',
        },
        {
          title: '查验对话压缩状态',
          detail: '长会话无需人工切窗，进入「上下文压缩」查看或微调自动总结触发百分比即可。',
        },
      ],
      keywords: ['runtime', 'node', 'python', 'venv', 'shell', 'compaction'],
      targets: [
        { label: '环境与权限', to: '/settings?page=runtime' },
        { label: '上下文压缩', to: '/settings?page=compaction' },
      ],
    },
    {
      id: 'watchdog',
      category: 'operations',
      badge: 'builtin',
      title: '进展监督（Watchdog）',
      shortDesc: '独立守护进程监控任务停滞与打转，支持证据问答与规则调整',
      summary: 'Watchdog 在独立子进程中读取业务库，发现任务停住、重复失败或 MCP 断连时记录事件并按规则升级；只自动执行白名单内的 MCP 重连。',
      supports: [
        { name: '任务体检与升级', tag: 'Watchdog Daemon', detail: '监控运行中任务的空闲与重复失败，按冷却时间调用判断模型并在升级时写入会话汇报。' },
        { name: '带证据问答', tag: 'Ask', detail: '基于 incident、动作账本和系统事件回答「为什么」，只引用真实证据编号。' },
        { name: '规则与模型', tag: 'Policy', detail: '可调整总开关、阈值、冷却时间，并为判断单独指定模型。' },
      ],
      howToSteps: [
        { title: '查看当前状态', detail: '进入设置 → 进展监督，先看概览与未恢复 incident。' },
        { title: '排查原因', detail: '在问答区输入问题，结合证据编号和动作账本定位原因。' },
      ],
      keywords: ['watchdog', '监督', '卡住', '打转', '进展'],
      targets: [{ label: '进展监督', to: '/settings?page=watchdog' }],
    },
    {
      id: 'local-capabilities',
      category: 'operations',
      badge: 'optional',
      title: '本机能力与内置浏览器',
      shortDesc: '让 AI 在 Buddy 专属浏览器、日常 Chrome 或服务端无头浏览器中操作网页',
      summary: '统一本机能力框架把客户端本机动作抽象为可开关、可审计的能力。桌面端支持 Buddy 专属真实浏览器（调用本机 Chrome/Edge 与独立档案）、CDP 直连日常 Chrome、后台静默模式和 Electron 内置窗口；支持域名策略、审批策略、截图、下载上传、标签页与人工接管，手机端单独访问时自动使用服务端无头浏览器。',
      supports: [
        { name: '浏览器动作', tag: 'Browser', detail: '支持打开网页、快照、读取正文、截图（整页/元素标注）、点击、悬停、填写、追加输入、下拉选择、按键、滚动、前进后退、刷新、等待、多标签页、下载、上传、批量操作、人工接管与关闭；手机端或未连接桌面时由服务端无头浏览器兜底。' },
        { name: '权限与审批', tag: 'Policy', detail: '默认关闭，需要用户在客户端设置中手动开启；支持允许/阻止域名列表与导航、外部提交、下载、上传、认证、破坏性操作审批策略，登录/验证码/支付可转为人工接管。' },
      ],
      howToSteps: [
        { title: '配置桌面能力（可选）', detail: '在已连接的桌面客户端打开设置 → Personal Agent 浏览器，打开开关后选择运行方式、首选浏览器、域名策略与审批策略；只使用手机端时可直接依赖服务端浏览器。' },
        { title: '让助手操作', detail: '在对话中让助手打开网页并读取或操作页面；遇到登录等敏感步骤由你手动完成。' },
      ],
      keywords: ['本机能力', '浏览器控制', '本地浏览器', 'local capability', 'browser'],
      targets: [{ label: 'Personal Agent 浏览器', to: '/settings?page=localCapabilities' }],
    },
    {
      id: 'server-about',
      category: 'operations',
      badge: 'builtin',
      title: '版本与维护',
      shortDesc: '查看客户端版本，维护服务器',
      summary: '客户端和服务器分别升级。',
      supports: [{ name: 'Docker Compose', detail: '保留原数据卷和主密钥。' }],
      howToSteps: [{ title: '更新', detail: '先备份服务器数据，再按部署说明更新服务并安装新版客户端。' }],
      faqIds: ['faq-server-data'],
      keywords: ['docker', 'compose'],
      targets: [{ label: '关于', to: '/settings?page=about' }],
    },
  ],
  faqs: [
    {
      id: 'faq-model-error',
      question: '发送消息提示 no_model 或 Router 一轮未完成（unanswered: model_error）',
      cause: '尚未设置可用默认对话模型，或上游接口认证/网络不通，亦或事件调度配置了不可用的 Router 专属模型。',
      steps: [
        '前往「模型 → LLM」，确认已填好有效 API Key、保存并至少开启且设 1 个模型为默认。',
        '检查模型 ID 是否真实受该服务商/网关支持（尤其是手动添加的自定义 ID）。',
        '如配置过代理或访问境外接口，前往「网络与代理」执行一次真实测试。',
        '前往「行为 → 事件调度」确认「助手会话模型」没有错选成失效型号（建议留空跟随默认）。',
      ],
      keywords: ['no_model', 'model_error', 'router', '一轮失败', '报错', '401', '404', '429'],
      targets: [
        { label: 'LLM 模型', to: '/settings?page=llm' },
        { label: '事件调度', to: '/settings?page=triage' },
        { label: '网络与代理', to: '/settings?page=network' },
      ],
    },
    {
      id: 'faq-server-running',
      question: '关闭电脑后，定时任务还会运行吗？',
      cause: '定时任务由服务器执行。',
      steps: ['保持容器运行，确认计划已启用。'],
      keywords: ['docker'],
    },
    {
      id: 'faq-address',
      question: '换网络后如何连接？',
      cause: '原先的地址可能已不可达。',
      steps: ['连接 Tailscale 或局域网，填写同一服务器的新地址后保存并重连。'],
      keywords: ['tailscale'],
    },
    {
      id: 'faq-channels-public-ip',
      question: '接入飞书、钉钉、企微、Slack 或 Telegram 需要公网服务器吗？',
      cause: '无需公网 IP 或内网穿透。五大 IM 均由服务器主动向外发起官方 WebSocket / Stream / Socket Mode / 长轮询连接。',
      steps: [
        '按各渠道页顶部的 4 步向导填好应用凭证，点击「测试连接」验证。',
        '若网络处于受限环境，请确保已在「网络与代理」配妥代理（Slack / Telegram 将自动沿用）。',
      ],
      keywords: ['公网', '域名', '穿透', 'ngrok', '飞书', '钉钉', '企业微信', 'slack', 'telegram'],
      targets: [
        { label: '飞书渠道', to: '/settings?page=channelFeishu' },
        { label: '网络与代理', to: '/settings?page=network' },
      ],
    },
    {
      id: 'faq-install-skill',
      question: '怎么给助手安装外部技能（GitHub / skills.sh）或自建技能？',
      cause: '不需要手改目录结构，只需开启内置的 skill-installer 与 skill-creator 两个元技能即可。',
      steps: [
        '前往「技能与工具 → 技能」，确认 skill-installer 与 skill-creator 均已打开。',
        '安装新技能：直接在聊天发送“帮我从 GitHub / skills.sh 安装 xxx 技能”。',
        '自建技能：和助手打磨好某个流程后，说一句“把这个做法保存成新技能”即可复用。',
      ],
      keywords: ['skill-installer', 'skill-creator', '安装技能', '自建技能', 'skills.sh', 'github'],
      targets: [{ label: '技能管理', to: '/settings?page=capabilitiesSkills' }],
    },
    {
      id: 'faq-server-data',
      question: '聊天记录与工作区保存在哪里？',
      cause: '服务器将数据保存在挂载至 /data 的数据卷。',
      steps: ['停服备份数据卷，另行保管 BUDDY_MASTER_KEY，恢复时两者都需要。'],
      keywords: ['备份'],
    },
  ],
};

const EN_CONTENT: GuideLocaleContent = {
  principles: [
    {
      id: 'single-thread',
      title: 'One main chat, quiet workers',
      detail: 'Prompts and scheduled reports meet in one conversation while workers run silently.',
    },
    {
      id: 'critical-interrupts',
      title: 'Only confirm what matters',
      detail: 'Routine drafting completes smoothly; confirmation cards appear only for risky or login steps.',
    },
    {
      id: 'artifact-first',
      title: 'Deliverables first, inline view',
      detail: 'Word, Excel, PPT, PDF, and media arrive as cards ready for instant in-app preview.',
    },
  ],
  quickSteps: [
    {
      id: 'step-profile',
      title: 'Set display name & reply style',
      detail: 'Define how Buddy addresses you, response tone, and level of detail so defaults persist.',
      target: { label: 'Preferences', to: '/settings?page=company' },
    },
    {
      id: 'step-model',
      title: 'Add a model key & set default LLM',
      detail: 'Connect built-in Wordless or any compatible endpoint, enable a chat model, and mark it default.',
      target: { label: 'LLM models', to: '/settings?page=llm' },
    },
    {
      id: 'step-search',
      title: 'Enable web search & weather city',
      detail: 'Follow built-in 3-step free-tier guides for Exa, Tavily, or Firecrawl and verify connectivity.',
      target: { label: 'Web & tools', to: '/settings?page=assistantTools' },
    },
    {
      id: 'step-connect',
      title: 'Connect more devices',
      detail: 'Use the same server address. Generate a code and approve each device separately.',
      target: { label: 'Server connection', to: '/settings?page=remote' },
    },
    {
      id: 'step-start',
      title: 'Send a prompt or create a schedule',
      detail: 'Drop files straight into Chat, or automate a morning brief or weekly recap in Schedules.',
      target: { label: 'Open Chat', to: '/chat' },
    },
  ],
  items: [
    {
      id: 'core-workflow',
      category: 'quickstart',
      badge: 'builtin',
      title: 'Daily Chat, Attachments & Previews',
      shortDesc: 'Composer keys, file drops, voice input & Office viewer',
      summary: 'Coordinate everything from one plain-language chat thread backed by rich in-app file viewers.',
      supports: [
        {
          name: 'Composer shortcuts',
          tag: 'Enter / Esc / ↑↓',
          detail: 'Send with Enter, Shift+Enter for newline, Esc to abort streaming, and ↑↓ for prompt recall.',
        },
        {
          name: 'Files, images & voice',
          tag: 'ASR / TTS',
          detail: 'Drag files directly into the input box, dictate via mic, or play spoken replies with configured models.',
        },
        {
          name: 'Built-in document viewer',
          tag: 'Office / PDF / HTML',
          detail: 'Preview Word, Excel, PPT, PDF, Markdown, sandboxed HTML, and images without leaving the app.',
        },
        {
          name: 'Cross-thread search',
          tag: 'Mod+K / Mod+F',
          detail: 'Search past conversations and worker results in real time by keyword or role.',
        },
      ],
      howToSteps: [
        {
          title: 'Describe the outcome plainly',
          detail: 'State the audience, output format, and quality bar—no special slash commands needed.',
        },
        {
          title: 'Branch threads cleanly',
          detail: 'Use Mod+Shift+N to open a fresh topic anytime while keeping older history searchable.',
        },
        {
          title: 'Approve checkpoints inline',
          detail: 'Whenever an approval or login takeover card appears in chat, act on it to resume work.',
        },
      ],
      tips: ['Long background tasks continue reliably while you switch to another topic or hide the window.'],
      keywords: ['chat', 'preview', 'word', 'excel', 'ppt', 'pdf', 'attachments', 'voice', 'search', 'approval'],
      targets: [{ label: 'Open Chat', to: '/chat' }],
    },
    {
      id: 'server-connection',
      category: 'quickstart',
      badge: 'builtin',
      title: 'Server connection',
      shortDesc: 'One workspace on computers and phones',
      summary: 'All devices connect to the same VPS or NAS, which stores chats and runs tasks.',
      supports: [{ name: 'Tailscale / LAN', detail: 'Each device can choose its own address.' }],
      howToSteps: [{ title: 'Pair', detail: 'Enter the server URL and six-digit code. Check the device name on the server and approve computers with desktop access and phones with default access.' }],
      keywords: ['tailscale', 'lan', 'Server connection'],
      faqIds: ['faq-server-running', 'faq-address'],
      targets: [{ label: 'Server connection', to: '/settings?page=remote' }],
    },
    {
      id: 'schedules-automation',
      category: 'quickstart',
      badge: 'builtin',
      title: 'Schedules & Recurring Automation',
      shortDesc: 'Timezone-aware briefs, weekly recaps & reminders',
      summary: 'Trigger prompts automatically on your preferred cadence and receive summaries back in Chat.',
      supports: [
        {
          name: '5 cadence rules',
          tag: 'Cron / IANA TZ',
          detail: 'Run once, daily, weekdays only, selected days weekly, or specific calendar days monthly.',
        },
        {
          name: '4 ready-to-use templates',
          tag: 'Quick Templates',
          detail: 'Start from Morning Brief, Workday Wrap-up, Weekly Recap, or One-time Reminder presets.',
        },
        {
          name: 'Sleep-safe catch-up',
          tag: 'Coalesced Runs',
          detail: 'Pause, resume, duplicate, or inspect run counts; missed runs during sleep coalesce into one catch-up.',
        },
      ],
      howToSteps: [
        {
          title: 'Create from Schedules view',
          detail: 'Pick a template or custom cadence, preview Next Run Time, and save.',
        },
        {
          title: 'Schedule directly in Chat',
          detail: 'Or ask Buddy directly: “Summarize my workspace progress every Friday at 5pm.”',
        },
      ],
      keywords: ['schedule', 'cron', 'reminder', 'brief', 'recurring', 'timezone', 'template'],
      targets: [{ label: 'Schedules', to: '/schedules' }],
    },
    {
      id: 'models-config',
      category: 'essentials',
      badge: 'core',
      title: 'Model Providers Hub',
      shortDesc: 'Configure LLM, Image, Video, Voice & Decision models',
      summary: 'Choose models independently. The server encrypts API keys at rest.',
      supports: [
        {
          name: 'Built-in Wordless gateway',
          tag: 'One-Key Gateway',
          detail: 'At https://newapi.20250230.xyz/v1: one key covers LLM, Image (GPT Image 2/2.5/2.6 & Gemini 3+), Decision, plus Fetch Models.',
        },
        {
          name: 'Chat & reasoning (LLM)',
          tag: '40+ Providers',
          detail: 'Built-in catalogs, custom OpenAI/Anthropic relays, OAuth sign-in, thinking effort, and pricing overrides.',
        },
        {
          name: 'Media generation (Image / Video)',
          tag: 'Multimodal',
          detail: 'Image covers OpenAI/Gemini/Seedream/Qwen; Video supports Seedance, Kling (AK:SK JWT), MiniMax, Veo, and fal.',
        },
        {
          name: 'Audio & classifiers (Voice / Decision)',
          tag: 'ASR · TTS · Classifier',
          detail: 'Voice sets ASR/TTS defaults; Decision powers fast triage pre-checks and watchdog checks.',
        },
      ],
      howToSteps: [
        {
          title: 'Activate at least one LLM',
          detail: 'Open LLM, enter your API key and save, toggle on a model, and click Set Default.',
        },
        {
          title: 'Apply official pricing',
          detail: 'Click Use Official Pricing on enabled rows so Usage analytics compute exact spend.',
        },
        {
          title: 'Enable optional media modalities',
          detail: 'Repeat inside Image, Video, Voice, or Decision pages whenever you need those tools.',
        },
      ],
      tips: ['Need an unlisted model ID from a relay? Click + Custom model at the bottom of the provider model list.'],
      faqIds: ['faq-model-error'],
      keywords: ['model', 'llm', 'wordless', 'api key', 'base url', 'image', 'video', 'voice', 'decision', 'oauth', 'reasoning', 'pricing'],
      targets: [
        { label: 'LLM', to: '/settings?page=llm' },
        { label: 'Image', to: '/settings?page=image' },
        { label: 'Video', to: '/settings?page=video' },
        { label: 'Voice', to: '/settings?page=voice' },
        { label: 'Decision', to: '/settings?page=decision' },
      ],
    },
    {
      id: 'personal-prefs',
      category: 'essentials',
      badge: 'core',
      title: 'Personal Preferences & Reply Style',
      shortDesc: 'Name, avatar, assistant alias, tone & persistent rules',
      summary: 'Shapes both your window identity badge and Buddy’s baseline tone and formatting habits.',
      supports: [
        {
          name: 'Identity & avatar',
          tag: 'Workspace ID',
          detail: 'Set workspace title, display name, local avatar (≤500 KB), and custom assistant name.',
        },
        {
          name: 'Tone & depth presets',
          tag: 'Style',
          detail: 'Pair Friendly/Balanced/Formal tone with Concise/Moderate/Detailed output length.',
        },
        {
          name: 'Extra standing instructions',
          tag: '≤500 chars',
          detail: 'Persist house rules such as “Lead with TL;DR; always include runnable snippets.”',
        },
      ],
      howToSteps: [
        {
          title: 'Save your baseline defaults',
          detail: 'Adjust names, tone presets, and optional custom directives in Personal preferences.',
        },
      ],
      keywords: ['preferences', 'name', 'avatar', 'tone', 'verbosity', 'style', 'company'],
      targets: [{ label: 'Preferences', to: '/settings?page=company' }],
    },
    {
      id: 'appearance',
      category: 'essentials',
      badge: 'optional',
      title: 'Appearance and language',
      shortDesc: 'Themes, font size and language',
      summary: 'Adjust the interface for comfortable reading.',
      supports: [{ name: 'Theme', detail: 'Choose a light or dark theme.' }],
      howToSteps: [{ title: 'Customize', detail: 'Choose a font size and interface language under Appearance.' }],
      keywords: ['font', 'theme'],
      targets: [
        { label: 'Appearance', to: '/settings?page=appearance' },
        { label: 'Desktop notifications', to: '/settings?page=notifications' },
        { label: 'Shortcuts', to: '/settings?page=shortcuts' },
      ],
    },
    {
      id: 'billing-usage',
      category: 'essentials',
      badge: 'optional',
      title: 'Billing Rules & Usage Analytics',
      shortDesc: 'Display currency, pricing rules & CSV cost attribution',
      summary: 'Immutable USD cost ledger across Router and Workers with flexible display rates and exports.',
      supports: [
        {
          name: 'Cost resolution priority',
          tag: 'Billing Policy',
          detail: 'Choose Provider First (recommended fallback to local table), Local Only, or Provider Bill Only.',
        },
        {
          name: 'Currency & custom FX',
          tag: 'USD / CNY',
          detail: 'View charts in USD or CNY with editable conversion rates while underlying records stay USD.',
        },
        {
          name: 'Drill-down charts & CSV',
          tag: 'Analytics',
          detail: 'Filter by date window, model, modality, source, and Router vs Worker share; export full CSV.',
        },
      ],
      howToSteps: [
        {
          title: 'Keep rates populated',
          detail: 'Apply official pricing on active models so requests never show up as unpriced.',
        },
        {
          title: 'Inspect or export spend',
          detail: 'Review trends and export monthly ledgers anytime inside Settings -> General -> Usage.',
        },
      ],
      keywords: ['billing', 'currency', 'usd', 'cny', 'usage', 'tokens', 'csv', 'cost'],
      targets: [
        { label: 'Billing', to: '/settings?page=billing' },
        { label: 'Usage', to: '/settings?page=usage' },
      ],
    },
    {
      id: 'event-triage',
      category: 'workflow',
      badge: 'optional',
      title: 'Event Triage & Tiered Routing',
      shortDesc: 'Filter noise at zero cost and pick a fast Router model',
      summary: 'Keep inbound chats, watched folders, and GitHub updates affordable using lightweight filtering.',
      supports: [
        {
          name: 'Zero-token deterministic rules',
          tag: 'Zero Cost',
          detail: 'Discard blank echoes or restrict sources (chat, folder watcher, queue, calendar, GitHub).',
        },
        {
          name: 'Decision pre-screening',
          tag: 'Threshold 0.5–0.9',
          detail: 'Route inbound items through a classifier first; fails open automatically if classifier errors.',
        },
        {
          name: 'Dedicated Router model',
          tag: 'Tiered Model',
          detail: 'Assign a fast low-cost Router model for instant orchestration while workers run heavy models.',
        },
      ],
      howToSteps: [
        {
          title: 'Pair a fast coordinator model',
          detail: 'In Event triage, assign a snappy model under Assistant Session Model (leave unset to follow default LLM).',
        },
      ],
      keywords: ['triage', 'router', 'classifier', 'filter', 'cost', 'github', 'threshold'],
      targets: [
        { label: 'Event triage', to: '/settings?page=triage' },
        { label: 'Decision models', to: '/settings?page=decision' },
      ],
    },
    {
      id: 'memory-rules',
      category: 'workflow',
      badge: 'optional',
      title: 'Long-Term Memory, Rules & Consolidation',
      shortDesc: 'Markdown memory docs, strict rules & background reflection',
      summary: 'Paired devices share Markdown memories stored in the server workspace.',
      supports: [
        {
          name: '4 Markdown memory domains',
          tag: 'USER / RULES / PLAYBOOK',
          detail: 'USER profile, strict RULES (up to 20 always-injected lines), PLAYBOOK lessons, and custom Topics.',
        },
        {
          name: 'Workspace standing rules',
          tag: 'workspaceRules',
          detail: 'Topic-keyed conventions enforced on background workers, updated cleanly by overwriting matching topics.',
        },
        {
          name: 'Automatic consolidation',
          tag: 'Auto-Consolidation',
          detail: 'Reflects after 8 new turns, 10m idle, user corrections, or compaction; includes manual run & logs.',
        },
      ],
      howToSteps: [
        {
          title: 'Pin non-negotiable rules',
          detail: 'Open What it remembers -> RULES.md and add hard formatting or safety instructions.',
        },
        {
          title: 'Run manual consolidation anytime',
          detail: 'Click consolidate inside Consolidation whenever you finish an important teaching session.',
        },
      ],
      keywords: ['memory', 'rules', 'playbook', 'workspace rules', 'consolidation', 'markdown'],
      targets: [
        { label: 'Memory workbench', to: '/settings?page=memory' },
        { label: 'Workspace rules', to: '/settings?page=workspaceRules' },
        { label: 'Consolidation', to: '/settings?page=consolidation' },
      ],
    },
    {
      id: 'skills-ecosystem',
      category: 'integrations',
      badge: 'optional',
      title: 'Built-in Skills & Conversational Skill Authoring',
      shortDesc: 'One-click Office suite plus chat-driven install & creation',
      summary: 'Skills inject concise capability menus while loading detailed SOPs only when truly needed.',
      supports: [
        {
          name: 'Built-in Office production suite',
          tag: 'Office / PDF',
          detail: 'Offline generation for Word, Excel, PPT, and PDF deliverables with one-click Enable All.',
        },
        {
          name: 'skill-installer',
          tag: 'GitHub / skills.sh',
          detail: 'Enable to browse, inspect, and install community skills via chat from GitHub, skills.sh, URLs, or zips.',
        },
        {
          name: 'skill-creator',
          tag: 'Self-Authoring',
          detail: 'Turn a tested multi-step workflow from chat into a permanent SKILL.md pack automatically.',
        },
      ],
      howToSteps: [
        {
          title: 'Enable built-in capabilities',
          detail: 'Go to Skills & tools -> Skills and click Enable All to prepare Office scripts and core packs.',
        },
        {
          title: 'Install or author from chat',
          detail: 'With skill-installer/creator enabled, ask Buddy in chat to install a skill or save your workflow.',
        },
      ],
      faqIds: ['faq-install-skill'],
      keywords: ['skill', 'office', 'word', 'excel', 'ppt', 'pdf', 'skill-creator', 'skill-installer', 'github', 'skills.sh'],
      targets: [{ label: 'Skills', to: '/settings?page=capabilitiesSkills' }],
    },
    {
      id: 'mcp-extensions',
      category: 'integrations',
      badge: 'optional',
      title: 'Official Connectors, MCP Servers & Extensions',
      shortDesc: 'One-click OAuth 2.1 personal connectors, standard MCP & local plugins',
      summary: 'Connect official personal & lifestyle services via local-first OAuth 2.1 or encrypted keys, plus any standard Streamable HTTP / stdio MCP server.',
      supports: [
        {
          name: 'One-click OAuth 2.1 connectors',
          tag: 'DCR · PKCE',
          detail: 'The server manages connector credentials and authorization.',
        },
        {
          name: 'Standard MCP & encrypted secret vault',
          tag: 'Streamable HTTP / stdio',
          detail: 'Deferred tool search, custom headers/env, advanced OAuth overrides, and mcp.json import with secrets stored encrypted outside mcp.json.',
        },
        {
          name: 'Approval & transaction guardrails',
          tag: 'Approval Gate',
          detail: 'Enforces human confirmation for destructive/external-write tools and transaction actions (food ordering, ride booking) with per-tool overrides.',
        },
        {
          name: 'Local Pi extensions',
          tag: '~/.pi/extensions',
          detail: 'Discovers .ts/.js extensions cleanly behind an explicit trust confirmation and displays all tools.',
        },
      ],
      howToSteps: [
        {
          title: 'Authorize an official connector',
          detail: 'Open MCP, click Connect & Authorize on any OAuth connector, or enter your official personal key for Amap, DiDi, or McDonald’s.',
        },
        {
          title: 'Add a custom MCP endpoint',
          detail: 'Click Custom MCP to configure a Streamable HTTP / stdio server or paste a standard mcpServers JSON snippet.',
        },
      ],
      keywords: ['mcp', 'oauth', 'dcr', 'stdio', 'http', 'notion', 'todoist', 'dida365', 'variflight', 'amap', 'extension', 'deferred', 'tools'],
      targets: [
        { label: 'MCP servers', to: '/settings?page=mcp' },
        { label: 'Extensions & tools', to: '/settings?page=capabilitiesExtensions' },
      ],
    },
    {
      id: 'channels-im-github',
      category: 'integrations',
      badge: 'optional',
      title: 'External Channels (6 IM Apps + GitHub)',
      shortDesc: 'Feishu, DingTalk, Slack, WeCom, Telegram, QQ Bot & GitHub sync',
      summary: 'Connect outbound via official sockets/polling with zero public IP or webhook forwarding needed.',
      supports: [
        {
          name: '6 instant-messaging connectors',
          tag: 'WebSocket / Stream / Poll',
          detail: 'Feishu/Lark, DingTalk, Slack (one-click Manifest YAML), WeCom Bot, Telegram, and official QQ Bot (DM & group @) with built-in guides.',
        },
        {
          name: 'Pairing whitelist & chat mirror',
          tag: 'Pairing Guard',
          detail: 'Approve unknown senders via pairing requests and optionally mirror external messages to Chat.',
        },
        {
          name: 'GitHub developer monitor',
          tag: 'ETag 304 + Tools',
          detail: 'Dual-PAT mode, /buddy anti-loop wake word, zero-quota 304 polling, plus PR diff/CI/Review tools.',
        },
        {
          name: 'Direct mobile connection',
          tag: 'Tailscale / LAN',
          detail: 'Use a server URL and pairing code. Your computer can stay off.',
        },
      ],
      howToSteps: [
        {
          title: 'Follow the 4-step platform card',
          detail: 'Expand the guide inside your chosen channel page to copy manifest/permission templates.',
        },
        {
          title: 'Test before toggling live',
          detail: 'Test the bot identity, then enable the channel. The server maintains the connection.',
        },
      ],
      tips: ['WeCom limits each BotID to 1 concurrent socket; Slack & Telegram automatically respect Network & proxy.'],
      faqIds: ['faq-channels-public-ip'],
      keywords: ['飞书', 'feishu', 'lark', '钉钉', 'dingtalk', 'slack', '企业微信', 'wecom', 'telegram', 'qq', 'github', 'android', 'tailscale'],
      targets: [
        { label: 'Server connection', to: '/settings?page=remote' },
        { label: 'Feishu', to: '/settings?page=channelFeishu' },
        { label: 'DingTalk', to: '/settings?page=channelDingtalk' },
        { label: 'Slack', to: '/settings?page=channelSlack' },
        { label: 'WeCom', to: '/settings?page=channelWecom' },
        { label: 'Telegram', to: '/settings?page=channelTelegram' },
        { label: 'QQ Bot', to: '/settings?page=channelQQ' },
        { label: 'GitHub', to: '/settings?page=channelGitHub' },
      ],
    },
    {
      id: 'web-tools',
      category: 'operations',
      badge: 'optional',
      title: 'Web search and weather',
      shortDesc: 'Search providers and default city',
      summary: 'The server makes search and weather requests.',
      supports: [{ name: 'Search provider', detail: 'Exa / Tavily / Firecrawl' }],
      howToSteps: [{ title: 'Test connection', detail: 'Enter and test a provider key, then choose the default provider and city.' }],
      keywords: ['weather', 'search'],
      targets: [{ label: 'Web tools', to: '/settings?page=assistantTools' }],
    },
    {
      id: 'network-proxy',
      category: 'operations',
      badge: 'optional',
      title: 'Network & Proxy',
      shortDesc: 'Unified outbound proxy for models, browser, channels & CLI',
      summary: 'Apply one proxy policy across API traffic, image endpoints, channels, and workspace git/npm subprocesses.',
      supports: [
        {
          name: '3 routing modes',
          tag: 'System / Direct / Manual',
          detail: 'Inherit OS proxy, force clean direct connections (ignoring env vars), or specify a custom server.',
        },
        {
          name: 'Auth & bypass domains',
          tag: 'HTTP / HTTPS / SOCKS5',
          detail: 'Encrypted proxy credentials plus wildcard domain bypass rules for internal intranet hosts.',
        },
        {
          name: 'Non-destructive link test',
          tag: 'IP Probe',
          detail: 'Verify port reachability and outbound IP through the proxy before saving your settings.',
        },
      ],
      howToSteps: [
        {
          title: 'Select mode and verify reachability',
          detail: 'Choose Manual if targeting a local port, enter protocol/port, run Test Connection, and save.',
        },
      ],
      keywords: ['network', 'proxy', 'socks5', 'http', 'direct', 'test', 'timeout'],
      targets: [{ label: 'Network & proxy', to: '/settings?page=network' }],
    },
    {
      id: 'runtime-compaction',
      category: 'operations',
      badge: 'optional',
      title: 'Server runtimes and compaction',
      shortDesc: 'Configure interpreters, shell policy and compaction',
      summary: 'Scripts run on the server. Use paths inside the container.',
      supports: [
        {
          name: 'Node & Python runtimes',
          tag: 'venv · uv · conda',
          detail: 'Check the executable path on the server before enabling it.',
        },
        {
          name: 'OCR (text recognition)',
          tag: 'PP-OCRv5',
          detail: 'PP-OCRv5 models ship with the server so the model can read text in images; toggle it and choose output detail.',
        },
        {
          name: 'Workspace shell guard',
          tag: 'Shell Policy',
          detail: 'The server requests approval according to policy.',
        },
        {
          name: 'Smart context compaction',
          tag: 'Router 272K Cap',
          detail: 'Auto-summarizes aging turns near limits; Workers follow true context windows, Router caps at 272K.',
        },
      ],
      howToSteps: [
        {
          title: 'Pin custom Python environments',
          detail: 'Add your project venv/conda path inside Runtime & shell -> Python and set it active.',
        },
        {
          title: 'Review compaction headroom',
          detail: 'Inspect background and blocking compaction thresholds inside Context compaction if desired.',
        },
      ],
      keywords: ['runtime', 'node', 'python', 'venv', 'shell', 'compaction'],
      targets: [
        { label: 'Runtime & shell', to: '/settings?page=runtime' },
        { label: 'Context compaction', to: '/settings?page=compaction' },
      ],
    },
    {
      id: 'watchdog',
      category: 'operations',
      badge: 'builtin',
      title: 'Progress watchdog',
      shortDesc: 'Independent daemon watches stalled or looping tasks and answers evidence-based questions',
      summary: 'Watchdog reads the business database from a separate child process, records stalled tasks, repeated failures and dropped MCPs, then escalates per policy while only auto-reconnecting allowlisted MCPs.',
      supports: [
        { name: 'Task checks and escalation', tag: 'Watchdog Daemon', detail: 'Watches running task idle and repeated failures, calls the judge model with cooldowns and writes a thread report on escalation.' },
        { name: 'Evidence Q&A', tag: 'Ask', detail: 'Answers why using incidents, action ledger and system events with verifiable citation IDs.' },
        { name: 'Policy and model', tag: 'Policy', detail: 'Tune thresholds, cooldowns, the global switch and a dedicated judge model.' },
      ],
      howToSteps: [
        { title: 'Inspect current status', detail: 'Open Settings -> Progress watchdog to review the overview and open incidents.' },
        { title: 'Ask for evidence', detail: 'Use the Q&A box to get a cited explanation from stored evidence.' },
      ],
      keywords: ['watchdog', 'stall', 'loop', 'progress'],
      targets: [{ label: 'Progress watchdog', to: '/settings?page=watchdog' }],
    },
    {
      id: 'local-capabilities',
      category: 'operations',
      badge: 'optional',
      title: 'Local capabilities and built-in browser',
      shortDesc: 'Let the AI operate web pages in Buddy Chrome, your daily Chrome, or the server headless browser',
      summary: 'The unified local capability framework exposes client-side actions as toggleable, auditable capabilities. On desktop it supports Buddy Chrome with an isolated profile, CDP attach to daily Chrome, headless mode, and an Electron built-in window, plus domain and approval policies, screenshots, downloads/uploads, tabs, and human takeover; phone-only sessions fall back to the server headless browser.',
      supports: [
        { name: 'Browser actions', tag: 'Browser', detail: 'Supports open, snapshot, read, screenshot (full page/annotations), click, hover, fill, type, select, key press, scroll, back/forward, reload, wait, tabs, download, upload, batch actions, human takeover, and close; phone-only sessions fall back to the server headless browser.' },
        { name: 'Permissions and approvals', tag: 'Policy', detail: 'Disabled by default and enabled in the desktop client; supports allow/block domain lists and approval policies for navigation, external submits, downloads, uploads, authentication, and destructive actions, with human takeover for login/CAPTCHA/payment flows.' },
      ],
      howToSteps: [
        { title: 'Configure desktop browser (optional)', detail: 'Open Settings -> Personal Agent browser in the connected desktop client, enable it, then choose the runtime mode, preferred browser, domain policy, and approval policy; phone-only users can rely on the server browser directly.' },
        { title: 'Ask the assistant', detail: 'Ask the assistant to open and inspect a web page; complete sensitive login steps yourself.' },
      ],
      keywords: ['local capability', 'browser control', 'built-in browser'],
      targets: [{ label: 'Personal Agent browser', to: '/settings?page=localCapabilities' }],
    },
    {
      id: 'server-about',
      category: 'operations',
      badge: 'builtin',
      title: 'Versions and maintenance',
      shortDesc: 'Check the client version and maintain the server',
      summary: 'Update the client and server separately.',
      supports: [{ name: 'Docker Compose', detail: 'Keep the data volume and master key.' }],
      howToSteps: [{ title: 'Update', detail: 'Back up the server, follow the deployment guide and install the new client.' }],
      faqIds: ['faq-server-data'],
      keywords: ['docker', 'compose'],
      targets: [{ label: 'About', to: '/settings?page=about' }],
    },
  ],
  faqs: [
    {
      id: 'faq-model-error',
      question: 'Getting no_model or Router turn failed (unanswered: model_error)',
      cause: 'No enabled default LLM is configured, or the upstream endpoint rejected/dropped the call, or Event Triage points to an invalid model.',
      steps: [
        'Open Models -> LLM, verify your API key is saved, enable at least one chat model, and set it as default.',
        'Confirm any custom model ID matches the exact name accepted by your relay.',
        'Check Settings -> Network & proxy and run Test Connection if using a proxy.',
        'In Behavior -> Event triage, make sure Assistant Session Model is valid (or leave blank to follow default LLM).',
      ],
      keywords: ['no_model', 'model_error', 'router', '401', '404', '429'],
      targets: [
        { label: 'LLM models', to: '/settings?page=llm' },
        { label: 'Event triage', to: '/settings?page=triage' },
        { label: 'Network & proxy', to: '/settings?page=network' },
      ],
    },
    {
      id: 'faq-server-running',
      question: 'Will schedules run if my computer is off?',
      cause: 'Schedules run on the server.',
      steps: ['Keep the container running and the schedule enabled.'],
      keywords: ['docker'],
    },
    {
      id: 'faq-address',
      question: 'How do I reconnect on another network?',
      cause: 'The previous address may be unreachable.',
      steps: ['Enter the new URL for the same server, then save and reconnect.'],
      keywords: ['tailscale'],
    },
    {
      id: 'faq-channels-public-ip',
      question: 'Do Feishu, DingTalk, WeCom, Slack, or Telegram require a public IP?',
      cause: 'No. All five integrations connect outbound over official WebSocket, Stream, Socket Mode, or Long Polling protocols.',
      steps: [
        'Fill in the bot credentials using each channel page’s 4-step guide and click Test Connection.',
        'For Slack or Telegram on restricted networks, configure Settings -> Network & proxy first.',
      ],
      keywords: ['public', 'webhook', 'tunnel', 'feishu', 'dingtalk', 'wecom', 'slack', 'telegram'],
      targets: [
        { label: 'Feishu channel', to: '/settings?page=channelFeishu' },
        { label: 'Network & proxy', to: '/settings?page=network' },
      ],
    },
    {
      id: 'faq-install-skill',
      question: 'How do I install external skills from GitHub / skills.sh or build my own?',
      cause: 'No manual folder management is needed once the two built-in meta-skills are switched on.',
      steps: [
        'Open Skills & tools -> Skills and verify skill-installer and skill-creator are enabled.',
        'Ask Buddy in chat to browse or install a skill from GitHub, skills.sh, or a URL.',
        'After refining a task workflow in chat, ask Buddy to save it as a new custom skill.',
      ],
      keywords: ['skill-installer', 'skill-creator', 'install skill', 'skills.sh', 'github'],
      targets: [{ label: 'Manage Skills', to: '/settings?page=capabilitiesSkills' }],
    },
    {
      id: 'faq-server-data',
      question: 'Where are chats and workspace files stored?',
      cause: 'Compose stores server data in the volume mounted at /data.',
      steps: ['Stop the service, back up the volume and keep BUDDY_MASTER_KEY separately. Both are needed for recovery.'],
      keywords: ['backup'],
    },
  ],
};

export function getGuideContent(language: string): GuideLocaleContent {
  return language.toLowerCase().startsWith('en') ? EN_CONTENT : ZH_CONTENT;
}

export function filterGuideItems(
  items: readonly GuideItem[],
  category: GuideCategory | 'all',
  query: string,
): GuideItem[] {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!needle) return true;
    const haystack = [
      item.title,
      item.shortDesc,
      item.summary,
      ...item.supports.flatMap((cap) => [cap.name, cap.tag ?? '', cap.detail]),
      ...item.howToSteps.flatMap((step) => [step.title, step.detail]),
      ...(item.tips ?? []),
      ...item.keywords,
      ...item.targets.map((target) => target.label),
    ]
      .join('\n')
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function filterGuideFaqs(faqs: readonly GuideFaq[], query: string): GuideFaq[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...faqs];
  return faqs.filter((faq) => {
    const haystack = [
      faq.question,
      faq.cause,
      ...faq.steps,
      ...faq.keywords,
      ...(faq.targets ?? []).map((target) => target.label),
    ]
      .join('\n')
      .toLowerCase();
    return haystack.includes(needle);
  });
}
