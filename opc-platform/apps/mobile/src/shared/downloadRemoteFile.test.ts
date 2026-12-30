import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadRemoteFile } from './downloadRemoteFile';
import { triggerFileDownload } from './mobileFileActions';
import type * as MobileFileActions from './mobileFileActions';

vi.mock('./mobileFileActions', async (importOriginal) => ({
  ...(await importOriginal<typeof MobileFileActions>()),
  triggerFileDownload: vi.fn(),
}));

const source = { kind: 'artifact', taskId: 'task', relPath: 'report.zip' } as const;
const call = vi.fn();
const bridge = {
  call,
  getState: vi.fn(() => ({ activeEndpoint: { httpBaseUrl: 'https://host' } })),
  resolveAssetUrl: vi.fn((path: string) => `https://host${path}`),
};
const download = () =>
  downloadRemoteFile(
    bridge as unknown as Parameters<typeof downloadRemoteFile>[0],
    source,
    'fallback.zip',
  );

beforeEach(() => {
  bridge.getState.mockReturnValue({ activeEndpoint: { httpBaseUrl: 'https://host' } });
  call.mockImplementation(async (method: string) => {
    if (method === 'docPreview.openSession') {
      return {
        ok: true,
        sessionId: 'download',
        docUrl: '/api/doc/file?sig=new',
        fileName: '原件.zip',
      };
    }
    return { ok: true };
  });
  vi.mocked(triggerFileDownload).mockResolvedValue('saved');
});

afterEach(() => vi.clearAllMocks());

describe('remote file downloads', () => {
  it('requests original-file access independently of preview limits', async () => {
    expect(await download()).toBe('saved');
    expect(call).toHaveBeenNthCalledWith(1, 'docPreview.openSession', {
      ...source,
      forDownload: true,
    });
    expect(triggerFileDownload).toHaveBeenCalledWith({
      url: 'https://host/api/doc/file?sig=new',
      fileName: '原件.zip',
    });
    expect(call).toHaveBeenLastCalledWith('docPreview.closeSession', { sessionId: 'download' });
    expect(call).not.toHaveBeenCalledWith(
      'docPreview.readAsset',
      expect.anything(),
      expect.anything(),
    );
  });

  it('keeps the session alive while Android is choosing or writing the destination', async () => {
    let finish!: (result: 'saved') => void;
    vi.mocked(triggerFileDownload).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = download();
    await vi.waitFor(() => expect(triggerFileDownload).toHaveBeenCalledOnce());
    expect(call).not.toHaveBeenCalledWith('docPreview.closeSession', expect.anything());
    finish('saved');
    expect(await pending).toBe('saved');
    expect(call).toHaveBeenLastCalledWith('docPreview.closeSession', { sessionId: 'download' });
  });

  it.each(['cancelled', 'failed'] as const)('closes the session after %s', async (result) => {
    vi.mocked(triggerFileDownload).mockResolvedValue(result);
    expect(await download()).toBe(result);
    expect(call).toHaveBeenLastCalledWith('docPreview.closeSession', { sessionId: 'download' });
  });

  it.each(['AP8BgA==', ''])(
    'reads relay-only files without losing bytes for %s',
    async (base64) => {
      bridge.getState.mockReturnValue({ activeEndpoint: { httpBaseUrl: '' } });
      call
        .mockResolvedValueOnce({ ok: true, sessionId: 'relay' })
        .mockResolvedValueOnce({ ok: true, base64, mimeType: 'application/zip' });
      expect(await download()).toBe('saved');
      expect(call).toHaveBeenNthCalledWith(
        2,
        'docPreview.readAsset',
        { sessionId: 'relay' },
        35_000,
      );
      const input = vi.mocked(triggerFileDownload).mock.calls[0]![0];
      expect(input.fileName).toBe('fallback.zip');
      expect(input.blob?.type).toBe('application/zip');
      expect(Buffer.from(await input.blob!.arrayBuffer())).toEqual(Buffer.from(base64, 'base64'));
      expect(call).toHaveBeenLastCalledWith('docPreview.closeSession', { sessionId: 'relay' });
    },
  );

  it.each([{ ok: false }, { ok: true }])('reports unreadable sources %j', async (result) => {
    call.mockResolvedValueOnce(result);
    expect(await download()).toBe('failed');
    expect(triggerFileDownload).not.toHaveBeenCalled();
  });

  it('cleans up after relay read errors', async () => {
    call
      .mockResolvedValueOnce({ ok: true, sessionId: 'relay' })
      .mockRejectedValueOnce(new Error('offline'));
    expect(await download()).toBe('failed');
    expect(triggerFileDownload).not.toHaveBeenCalled();
    expect(call).toHaveBeenLastCalledWith('docPreview.closeSession', { sessionId: 'relay' });
  });

  it('does not turn a successful save into failure when session cleanup fails', async () => {
    call.mockImplementation(async (method: string) => {
      if (method === 'docPreview.closeSession') throw new Error('offline');
      return { ok: true, sessionId: 'download', docUrl: '/api/doc/file' };
    });
    expect(await download()).toBe('saved');
  });
});
