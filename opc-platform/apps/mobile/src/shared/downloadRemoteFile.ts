import type { DocPreviewOpenResult, DocPreviewSource } from '@opc/shared/ipc';
import type { RemoteOpcBridge } from '../transport/remoteOpcBridge';
import {
  decodeBase64ToBytes,
  triggerFileDownload,
  type FileDownloadResult,
} from './mobileFileActions';

type DownloadBridge = Pick<RemoteOpcBridge, 'call' | 'getState' | 'resolveAssetUrl'>;

export async function downloadRemoteFile(
  bridge: DownloadBridge,
  source: DocPreviewSource,
  fallbackName: string,
): Promise<FileDownloadResult> {
  let sessionId: string | undefined;
  try {
    const opened = await bridge.call<DocPreviewOpenResult>('docPreview.openSession', {
      ...source,
      forDownload: true,
    });
    sessionId = opened.sessionId;
    if (!opened.ok) return 'failed';
    const fileName = opened.fileName || fallbackName;
    const hasHttpBase = Boolean(bridge.getState().activeEndpoint?.httpBaseUrl);
    if (opened.docUrl && hasHttpBase) {
      return await triggerFileDownload({ url: bridge.resolveAssetUrl(opened.docUrl), fileName });
    }
    if (!sessionId) return 'failed';
    const asset = await bridge.call<{ ok: boolean; mimeType?: string; base64?: string }>(
      'docPreview.readAsset',
      { sessionId },
      35_000,
    );
    if (!asset.ok || asset.base64 == null) return 'failed';
    const bytes = decodeBase64ToBytes(asset.base64);
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([buffer], { type: asset.mimeType || 'application/octet-stream' });
    return await triggerFileDownload({ blob, fileName });
  } catch {
    return 'failed';
  } finally {
    // 原生写入完成或用户取消之后才释放地址，避免系统保存时文件已失效。
    if (sessionId) {
      void bridge.call('docPreview.closeSession', { sessionId }).catch(() => undefined);
    }
  }
}
