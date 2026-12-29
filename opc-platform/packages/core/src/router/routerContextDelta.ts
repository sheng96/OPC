import { createHash } from "node:crypto";

export interface RouterDynamicContextBlocks {
  prefs?: string;
  user?: string;
  rules?: string;
  topics?: string;
  facts?: string;
  date?: string;
  mcpAlerts?: string;
  board?: string;
  schedules?: string;
}

type BlockKey = keyof RouterDynamicContextBlocks;

const BLOCK_ORDER: readonly BlockKey[] = [
  "prefs",
  "user",
  "rules",
  "topics",
  "facts",
  "date",
  "mcpAlerts",
  "board",
  "schedules",
];

const CLEARED_LABELS: Record<BlockKey, string> = {
  prefs: "回复偏好设置已恢复默认",
  user: "用户画像（USER.md）已清空",
  rules: "长期铁律（RULES.md）已清空",
  topics: "专题记忆目录已清空",
  facts: "工作台长期规矩已清空",
  date: "日期信息已清空",
  mcpAlerts: "外部服务当前无待授权、缺少密钥或异常告警",
  board: "当前暂无活跃工作线",
  schedules: "当前暂无生效中的定时计划",
};

export interface RouterDeltaPersistedState {
  baselineKey: string;
  hashes: Partial<Record<BlockKey, string>>;
}

export interface RouterContextDeltaStorage {
  read(): unknown;
  write(state: RouterDeltaPersistedState): void;
}

function validateState(value: unknown): RouterDeltaPersistedState | null {
  if (!value || typeof value !== "object") return null;
  const state = value as Partial<RouterDeltaPersistedState>;
  if (
    typeof state.baselineKey !== "string" ||
    !state.baselineKey ||
    !state.hashes ||
    typeof state.hashes !== "object" ||
    Array.isArray(state.hashes)
  )
    return null;
  const hashes: RouterDeltaPersistedState["hashes"] = {};
  for (const key of BLOCK_ORDER) {
    const hash = state.hashes[key];
    if (hash === undefined) continue;
    if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) return null;
    hashes[key] = hash;
  }
  return { baselineKey: state.baselineKey, hashes };
}

export class RouterContextDeltaTracker {
  private state: RouterDeltaPersistedState | null = null;

  constructor(private readonly storage?: RouterContextDeltaStorage) {
    try {
      this.state = validateState(storage?.read());
    } catch {
      // 缓存损坏或读取失败时重新注入完整上下文。
    }
  }

  prepare(
    baselineKey: string,
    blocks: RouterDynamicContextBlocks,
  ): { prefix: string | undefined; commit: () => void } {
    const normalized: Partial<Record<BlockKey, string>> = {};
    const hashes: RouterDeltaPersistedState["hashes"] = {};
    for (const key of BLOCK_ORDER) {
      const value = blocks[key]?.trim();
      if (!value) continue;
      normalized[key] = value;
      hashes[key] = createHash("sha256").update(value).digest("hex");
    }

    const fresh =
      baselineKey === "empty" ||
      !this.state ||
      this.state.baselineKey !== baselineKey;
    const sections: string[] = [];
    for (const key of BLOCK_ORDER) {
      if (!fresh && this.state?.hashes[key] === hashes[key]) continue;
      if (normalized[key]) sections.push(normalized[key]);
      else if (!fresh && this.state?.hashes[key])
        sections.push(`- ${CLEARED_LABELS[key]}`);
    }
    const prefix =
      sections.length > 0
        ? [
            fresh
              ? "## 会话初始上下文（长期有效，后续仅在变动时增量更新）"
              : "## [上下文更新]（以下同名部分完整替换旧内容，未列出的旧条目不再适用）",
            ...sections,
          ].join("\n\n")
        : undefined;
    if (!fresh && !prefix)
      return { prefix: undefined, commit: () => undefined };

    return {
      prefix,
      // 只有输入成功处理后才能记住指纹，失败重试仍需携带更新。
      commit: () => this.save({ baselineKey, hashes }),
    };
  }

  bindBaselineKey(baselineKey: string): void {
    if (
      !this.state ||
      this.state.baselineKey !== "empty" ||
      baselineKey === "empty"
    )
      return;
    this.save({ ...this.state, baselineKey });
  }

  reset(): void {
    this.state = null;
  }

  private save(state: RouterDeltaPersistedState): void {
    this.state = state;
    try {
      this.storage?.write(state);
    } catch {
      // 持久化失败不会阻断对话，下次启动可重新注入。
    }
  }
}
