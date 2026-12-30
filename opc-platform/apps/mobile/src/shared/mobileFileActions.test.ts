import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveNativeFile, supportsNativeFileSave } from '../native/fileSave';
import { triggerFileDownload } from './mobileFileActions';

vi.mock('../native/fileSave', () => ({
  saveNativeFile: vi.fn(),
  supportsNativeFileSave: vi.fn(),
}));

class TestFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload?.();
    });
  }
}

beforeEach(() => {
  vi.mocked(supportsNativeFileSave).mockReturnValue(true);
  vi.mocked(saveNativeFile).mockResolvedValue({ ok: true });
  vi.stubGlobal('FileReader', TestFileReader);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Android file saving', () => {
  it.each(['https://host/api/media/video?token=abc', 'http://192.168.1.2/file.pdf'])(
    'streams HTTP files through the native bridge for %s',
    async (url) => {
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      expect(await triggerFileDownload({ url, fileName: ' 报告.pdf ' })).toBe('saved');
      expect(saveNativeFile).toHaveBeenCalledWith({
        url,
        fileName: '报告.pdf',
        mimeType: undefined,
      });
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('waits for the native write to finish before reporting success', async () => {
    let finish!: (result: { ok: boolean }) => void;
    vi.mocked(saveNativeFile).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    let settled = false;
    const pending = triggerFileDownload({
      url: 'https://host/file',
      fileName: 'file',
    }).then((result) => {
      settled = true;
      return result;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish({ ok: true });
    expect(await pending).toBe('saved');
  });

  it.each([
    [{ ok: false, cancelled: true }, 'cancelled'],
    [{ ok: false, error: 'http_404' }, 'failed'],
    [{ ok: false, error: 'no_space' }, 'failed'],
  ] as const)('preserves the native outcome %j', async (nativeResult, expected) => {
    vi.mocked(saveNativeFile).mockResolvedValue(nativeResult);
    expect(
      await triggerFileDownload({
        url: 'https://host/file',
        fileName: 'file',
      }),
    ).toBe(expected);
  });

  it('does not silently fall back to WebView anchors when the native bridge rejects', async () => {
    const createElement = vi.fn();
    vi.stubGlobal('document', { createElement });
    vi.mocked(saveNativeFile).mockRejectedValue(new Error('not implemented'));
    expect(await triggerFileDownload({ url: 'https://host/file', fileName: 'file' })).toBe(
      'failed',
    );
    expect(createElement).not.toHaveBeenCalled();
  });

  it.each(['image/png', 'audio/mpeg', 'video/mp4', 'application/pdf'])(
    'passes exact Blob bytes and MIME for %s',
    async (mimeType) => {
      const bytes = new Uint8Array([0, 255, 1, 128]);
      const blob = new Blob([bytes], { type: mimeType });
      expect(await triggerFileDownload({ blob, fileName: '文件' })).toBe('saved');
      expect(saveNativeFile).toHaveBeenCalledWith({
        dataBase64: 'AP8BgA==',
        mimeType,
        fileName: '文件',
      });
    },
  );

  it('saves Unicode text and empty files without treating empty content as missing', async () => {
    expect(
      await triggerFileDownload({
        text: '你好',
        fileName: '笔记.md',
        mimeType: 'text/markdown',
      }),
    ).toBe('saved');
    expect(saveNativeFile).toHaveBeenLastCalledWith({
      dataBase64: Buffer.from('你好').toString('base64'),
      mimeType: 'text/markdown',
      fileName: '笔记.md',
    });
    expect(await triggerFileDownload({ text: '', fileName: '' })).toBe('saved');
    expect(saveNativeFile).toHaveBeenLastCalledWith({
      dataBase64: '',
      mimeType: 'text/plain;charset=utf-8',
      fileName: 'download',
    });
  });

  it.each(['blob:https://localhost/cached-file', 'data:image/png;base64,AA=='])(
    'reads WebView-local URLs before sending bytes to Android for %s',
    async (url) => {
      const fetch = vi
        .fn()
        .mockResolvedValue(new Response(new Blob(['cached'], { type: 'image/png' })));
      vi.stubGlobal('fetch', fetch);
      expect(await triggerFileDownload({ url, fileName: 'photo.png' })).toBe('saved');
      expect(fetch).toHaveBeenCalledWith(url);
      expect(saveNativeFile).toHaveBeenCalledWith({
        dataBase64: Buffer.from('cached').toString('base64'),
        mimeType: 'image/png',
        fileName: 'photo.png',
      });
    },
  );

  it.each(['', 'javascript:alert(1)', 'file:///private/file'])(
    'rejects missing or unsupported URL %s',
    async (url) => {
      expect(await triggerFileDownload({ url, fileName: 'file' })).toBe('failed');
      expect(saveNativeFile).not.toHaveBeenCalled();
    },
  );

  it('reports local media read failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('revoked Blob')));
    expect(await triggerFileDownload({ url: 'blob:expired', fileName: 'file' })).toBe('failed');
    expect(saveNativeFile).not.toHaveBeenCalled();
  });

  it('reports FileReader failures', async () => {
    vi.stubGlobal(
      'FileReader',
      class extends TestFileReader {
        override readAsDataURL() {
          this.onerror?.();
        }
      },
    );
    expect(await triggerFileDownload({ text: 'text', fileName: 'file' })).toBe('failed');
  });
});

describe('browser file downloading', () => {
  const anchor = {
    href: '',
    download: '',
    style: { display: '' },
    click: vi.fn(),
  };
  const appendChild = vi.fn();
  const removeChild = vi.fn();

  beforeEach(() => {
    vi.mocked(supportsNativeFileSave).mockReturnValue(false);
    vi.stubGlobal('document', {
      createElement: () => anchor,
      body: { appendChild, removeChild },
    });
    vi.stubGlobal('window', { setTimeout: vi.fn() });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:download');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  it('keeps Blob downloads in browsers and reports only the download request', async () => {
    expect(await triggerFileDownload({ text: 'text', fileName: 'report.txt' })).toBe('started');
    expect(anchor.download).toBe('report.txt');
    expect(anchor.href).toBe('blob:download');
    expect(anchor.click).toHaveBeenCalledOnce();
    expect(saveNativeFile).not.toHaveBeenCalled();
    const [cleanup] = vi.mocked(window.setTimeout).mock.calls[0]!;
    (cleanup as () => void)();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:download');
  });

  it('falls back to an HTTP link when browser CORS blocks reading', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('CORS')));
    expect(await triggerFileDownload({ url: 'https://host/file', fileName: 'file' })).toBe(
      'started',
    );
    expect(anchor.href).toBe('https://host/file');
    expect(anchor.click).toHaveBeenCalledOnce();
  });

  it('reports HTTP errors without claiming a download started', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('missing', { status: 404 })));
    expect(await triggerFileDownload({ url: 'https://host/missing', fileName: 'file' })).toBe('failed');
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it('supports valid empty HTTP downloads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('')));
    expect(await triggerFileDownload({ url: 'https://host/empty', fileName: 'file' })).toBe('started');
    expect(anchor.click).toHaveBeenCalledOnce();
  });

  it('reports restricted Blob URL creation', async () => {
    vi.mocked(URL.createObjectURL).mockImplementation(() => { throw new Error('blocked'); });
    expect(await triggerFileDownload({ text: 'text', fileName: 'file' })).toBe('failed');
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it('reports a missing browser environment', async () => {
    vi.stubGlobal('document', undefined);
    expect(await triggerFileDownload({ text: 'text', fileName: 'file' })).toBe('failed');
  });
});
