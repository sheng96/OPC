import { IpcChatTransport } from '@/shared/api/ipcTransport';
import { setChatTransport } from '@/shared/api/chatTransport';
import { IpcWorkTransport } from '@/shared/api/ipcWorkTransport';
import { setWorkTransport } from '@/shared/api/workTransport';
import { installDesktopReplyNotifier } from './desktopReplyNotifier';

let stopReplyNotifier: (() => void) | null = null;

/**
 * Composition root for data plumbing.
 *
 * Installed only after the mandatory server session has authenticated and received
 * server-granted desktop permissions. There is no local business data layer.
 */
export function bootstrap(): void {
  const bridge = window.opc;
  if (!bridge) {
    throw new Error('尚未完成服务器认证，无法初始化桌面业务。');
  }

  document.documentElement.dataset.shell = 'electron';
  document.documentElement.dataset.platform =
    bridge.platform === 'darwin' ? 'macos' : bridge.platform === 'win32' ? 'windows' : 'linux';

  setChatTransport(new IpcChatTransport(bridge));
  setWorkTransport(new IpcWorkTransport(bridge.work));
  stopReplyNotifier?.();
  stopReplyNotifier = installDesktopReplyNotifier(bridge);
}
