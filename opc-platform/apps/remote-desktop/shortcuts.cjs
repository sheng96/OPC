const fs = require('node:fs');
const path = require('node:path');

const SHORTCUT_ACTION_IDS = [
  'searchMessages',
  'newChat',
  'focusComposer',
  'attachFiles',
  'toggleVoice',
  'stopGeneration',
  'goChat',
  'goSchedules',
  'goSettings',
  'goShortcuts',
  'newSchedule',
  'zoomIn',
  'zoomOut',
  'zoomReset',
  'toggleTheme',
  'toggleBuddy',
];

const DEFAULT_SHORTCUT_BINDINGS = {
  searchMessages: 'Mod+K',
  newChat: 'Mod+Shift+N',
  focusComposer: 'Mod+L',
  attachFiles: 'Mod+U',
  toggleVoice: 'Mod+Shift+M',
  stopGeneration: 'Mod+Period',
  goChat: 'Mod+1',
  goSchedules: 'Mod+2',
  goSettings: 'Mod+Comma',
  goShortcuts: 'Mod+Slash',
  newSchedule: 'Mod+N',
  zoomIn: 'Mod+Equal',
  zoomOut: 'Mod+Minus',
  zoomReset: 'Mod+0',
  toggleTheme: 'Mod+Shift+D',
  toggleBuddy: 'Mod+Shift+B',
};

const DEFAULT_GLOBAL_SUMMON_ACCELERATOR = 'Alt+Shift+B';
const DEFAULT_SHORTCUT_SETTINGS = {
  globalSummon: { enabled: true, accelerator: DEFAULT_GLOBAL_SUMMON_ACCELERATOR },
  bindings: {},
};

const KEY_ALIASES = {
  ',': 'Comma',
  comma: 'Comma',
  '.': 'Period',
  period: 'Period',
  '/': 'Slash',
  slash: 'Slash',
  '=': 'Equal',
  '+': 'Equal',
  plus: 'Equal',
  equal: 'Equal',
  '-': 'Minus',
  minus: 'Minus',
  '[': 'BracketLeft',
  bracketleft: 'BracketLeft',
  ']': 'BracketRight',
  bracketright: 'BracketRight',
  '\\': 'Backslash',
  backslash: 'Backslash',
  ';': 'Semicolon',
  semicolon: 'Semicolon',
  "'": 'Quote',
  quote: 'Quote',
  '`': 'Backquote',
  backquote: 'Backquote',
  ' ': 'Space',
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
};

const VALID_MAIN_KEYS = new Set([
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
  ...'0123456789'.split(''),
  ...Array.from({ length: 12 }, (_, index) => `F${index + 1}`),
  'Comma', 'Period', 'Slash', 'Equal', 'Minus', 'BracketLeft', 'BracketRight',
  'Backslash', 'Semicolon', 'Quote', 'Backquote', 'Space', 'Tab', 'Enter',
  'Up', 'Down', 'Left', 'Right',
]);

const RESERVED_APP_COMBOS = new Set([
  'Mod+C', 'Mod+V', 'Mod+X', 'Mod+A', 'Mod+Z', 'Mod+Y', 'Mod+Shift+Z',
  'Mod+Shift+V', 'Mod+Q', 'Mod+W', 'Alt+F4',
]);

const ELECTRON_KEY_MAP = {
  Comma: ',', Period: '.', Slash: '/', Equal: '=', Minus: '-',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
  Quote: "'", Backquote: '`', Space: 'Space', Tab: 'Tab', Enter: 'Return',
  Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right',
};

function parseShortcutCombo(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const parts = trimmed.endsWith('++')
    ? [...trimmed.slice(0, -2).split('+'), '+']
    : trimmed.split('+');
  let mod = false;
  let alt = false;
  let shift = false;
  let key = null;
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) return null;
    const lower = part.toLowerCase();
    if (['mod', 'cmd', 'command', 'ctrl', 'control', 'commandorcontrol', 'cmdorctrl'].includes(lower)) {
      mod = true;
      continue;
    }
    if (['alt', 'option', 'opt'].includes(lower)) {
      alt = true;
      continue;
    }
    if (lower === 'shift') {
      shift = true;
      continue;
    }
    if (key !== null) return null;
    const mapped =
      KEY_ALIASES[lower] ??
      (part.length === 1 && /[a-z0-9]/i.test(part)
        ? part.toUpperCase()
        : /^f([1-9]|1[0-2])$/i.test(part)
          ? part.toUpperCase()
          : part);
    if (!VALID_MAIN_KEYS.has(mapped)) return null;
    key = mapped;
  }
  if (!key) return null;
  return { mod, alt, shift, key };
}

function formatCanonicalCombo(parsed) {
  const parts = [];
  if (parsed.mod) parts.push('Mod');
  if (parsed.alt) parts.push('Alt');
  if (parsed.shift) parts.push('Shift');
  parts.push(parsed.key);
  return parts.join('+');
}

function normalizeShortcutCombo(raw) {
  const parsed = parseShortcutCombo(raw);
  return parsed ? formatCanonicalCombo(parsed) : null;
}

function isReservedAppCombo(combo) {
  const normalized = normalizeShortcutCombo(combo);
  return normalized !== null && RESERVED_APP_COMBOS.has(normalized);
}

function isValidAppShortcutCombo(combo) {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return false;
  const isFnKey = /^F([1-9]|1[0-2])$/.test(parsed.key);
  if (!parsed.mod && !parsed.alt && !isFnKey) return false;
  return !RESERVED_APP_COMBOS.has(formatCanonicalCombo(parsed));
}

function toElectronAccelerator(combo) {
  const parsed = parseShortcutCombo(combo);
  if (!parsed) return null;
  if (!parsed.mod && !parsed.alt) return null;
  const canonical = formatCanonicalCombo(parsed);
  if (RESERVED_APP_COMBOS.has(canonical)) return null;
  const parts = [];
  if (parsed.mod) parts.push('CommandOrControl');
  if (parsed.alt) parts.push('Alt');
  if (parsed.shift) parts.push('Shift');
  parts.push(ELECTRON_KEY_MAP[parsed.key] ?? parsed.key);
  return parts.join('+');
}

function createShortcutService({ prefsPath, isHeadless = false, onSummon, onChanged }) {
  let settings;
  let registeredAccelerator = null;
  let globalRegistered = false;
  let globalError;
  let suspended = false;
  let disposed = false;

  function defaults() {
    return {
      globalSummon: { ...DEFAULT_SHORTCUT_SETTINGS.globalSummon },
      bindings: {},
    };
  }

  function load() {
    try {
      if (!fs.existsSync(prefsPath)) return defaults();
      const parsed = JSON.parse(fs.readFileSync(prefsPath, 'utf8')) || {};
      const rawAcc = parsed.globalSummon?.accelerator;
      const normalizedAcc =
        typeof rawAcc === 'string'
          ? rawAcc.trim() === ''
            ? ''
            : (normalizeShortcutCombo(rawAcc) ?? DEFAULT_GLOBAL_SUMMON_ACCELERATOR)
          : DEFAULT_GLOBAL_SUMMON_ACCELERATOR;
      const enabled =
        typeof parsed.globalSummon?.enabled === 'boolean'
          ? parsed.globalSummon.enabled && Boolean(normalizedAcc)
          : DEFAULT_SHORTCUT_SETTINGS.globalSummon.enabled;
      const bindings = {};
      if (parsed.bindings && typeof parsed.bindings === 'object') {
        for (const id of SHORTCUT_ACTION_IDS) {
          const candidate = parsed.bindings[id];
          if (candidate === '') bindings[id] = '';
          else if (typeof candidate === 'string') {
            const normalized = normalizeShortcutCombo(candidate);
            if (normalized && isValidAppShortcutCombo(normalized) && normalized !== DEFAULT_SHORTCUT_BINDINGS[id]) {
              bindings[id] = normalized;
            }
          }
        }
      }
      return { globalSummon: { enabled, accelerator: normalizedAcc }, bindings };
    } catch {
      return defaults();
    }
  }

  function save(next) {
    fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
    const tmp = `${prefsPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, prefsPath);
  }

  function snapshot() {
    return {
      globalSummon: { ...settings.globalSummon },
      bindings: { ...settings.bindings },
      globalRegistered,
      ...(globalError ? { globalError } : {}),
    };
  }

  function unregisterCurrent() {
    if (!registeredAccelerator) return;
    const prev = registeredAccelerator;
    registeredAccelerator = null;
    try {
      require('electron').globalShortcut.unregister(prev);
    } catch {
      /* 退出阶段系统可能已销毁快捷键管理器 */
    }
  }

  function syncGlobalShortcut() {
    if (disposed || isHeadless) {
      globalRegistered = false;
      globalError = undefined;
      return;
    }
    unregisterCurrent();
    globalRegistered = false;
    globalError = undefined;
    if (suspended) return;
    const { enabled, accelerator } = settings.globalSummon;
    if (!enabled || !accelerator) return;
    const electronAcc = toElectronAccelerator(accelerator);
    if (!electronAcc) {
      globalError = '快捷键格式不支持系统级注册，请包含 Ctrl/Cmd 或 Alt 修饰键';
      return;
    }
    try {
      const ok = require('electron').globalShortcut.register(electronAcc, () => {
        if (!disposed) onSummon?.();
      });
      if (ok) {
        registeredAccelerator = electronAcc;
        globalRegistered = true;
      } else {
        globalError = '该快捷键可能已被系统或其他应用占用，请更换组合键';
      }
    } catch (error) {
      globalError = error instanceof Error ? error.message : '注册系统全局快捷键失败，请更换组合键';
    }
  }

  function update(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('shortcuts:update 参数非法');
    }
    const next = {
      globalSummon: { ...settings.globalSummon },
      bindings: { ...settings.bindings },
    };
    if (patch.globalSummon && typeof patch.globalSummon === 'object') {
      if (typeof patch.globalSummon.enabled === 'boolean') {
        next.globalSummon.enabled = patch.globalSummon.enabled;
      }
      if (patch.globalSummon.accelerator !== undefined) {
        const raw = String(patch.globalSummon.accelerator).trim();
        if (raw === '') {
          next.globalSummon.accelerator = '';
          next.globalSummon.enabled = false;
        } else {
          const normalized = normalizeShortcutCombo(raw);
          if (!normalized || !toElectronAccelerator(normalized)) {
            throw new Error('全局快捷键必须包含 Ctrl/Cmd 或 Alt 修饰键，且不能为系统保留键');
          }
          next.globalSummon.accelerator = normalized;
        }
      }
    }
    if (patch.bindings && typeof patch.bindings === 'object') {
      for (const [key, rawValue] of Object.entries(patch.bindings)) {
        if (!SHORTCUT_ACTION_IDS.includes(key)) continue;
        if (rawValue === null) {
          delete next.bindings[key];
          continue;
        }
        if (typeof rawValue !== 'string') continue;
        const trimmed = rawValue.trim();
        if (trimmed === '') {
          next.bindings[key] = '';
          continue;
        }
        const normalized = normalizeShortcutCombo(trimmed);
        if (!normalized || isReservedAppCombo(normalized) || !isValidAppShortcutCombo(normalized)) {
          throw new Error(`无效或系统保留的快捷键：${rawValue}`);
        }
        if (normalized === DEFAULT_SHORTCUT_BINDINGS[key]) delete next.bindings[key];
        else next.bindings[key] = normalized;
      }
    }
    settings = next;
    save(next);
    syncGlobalShortcut();
    const result = snapshot();
    onChanged?.(result);
    return result;
  }

  function reset() {
    settings = defaults();
    save(settings);
    syncGlobalShortcut();
    const result = snapshot();
    onChanged?.(result);
    return result;
  }

  function setGlobalSuspended(nextSuspended) {
    if (suspended === nextSuspended || disposed) return;
    suspended = nextSuspended;
    if (suspended) unregisterCurrent();
    else syncGlobalShortcut();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    unregisterCurrent();
    globalRegistered = false;
    globalError = undefined;
  }

  settings = load();
  syncGlobalShortcut();

  return {
    getSnapshot: snapshot,
    update,
    reset,
    setGlobalSuspended,
    dispose,
  };
}

module.exports = {
  SHORTCUT_ACTION_IDS,
  DEFAULT_SHORTCUT_BINDINGS,
  DEFAULT_SHORTCUT_SETTINGS,
  createShortcutService,
  normalizeShortcutCombo,
  isValidAppShortcutCombo,
  toElectronAccelerator,
};
