// 单测固定中文环境，避免依赖宿主机 LANG（CI 为 C.UTF-8 → en-US）导致用例结果漂移。
Object.defineProperty(globalThis.navigator, 'language', { value: 'zh-CN', configurable: true });
