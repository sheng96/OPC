import { afterEach, describe, expect, it } from 'vitest';
import { configureNativeImageLoader, createWorkerImageProcessor, loadNativeImageBackend, type NativeImageHandle } from '../work/imageProcessor';
import { handleChatMediaProtocol } from '../chat/mediaProtocol';
import { handleDocProtocol } from '../preview/docProtocol';
import type { ProtocolSession } from './protocol';

afterEach(() => configureNativeImageLoader(undefined));

describe('portable host capability seams', () => {
  it('has no implicit native decoder and reports unsupported conversion without claiming success', async () => {
    configureNativeImageLoader(undefined);
    expect(await loadNativeImageBackend()).toBeNull();
    const processor = createWorkerImageProcessor();
    expect(await processor.prepare(new Uint8Array([1, 2]), 'image/png', { maxWidth: 20, maxHeight: 20, maxBytes: 100 })).toMatchObject({ data: 'AQI=', mimeType: 'image/png' });
    expect(await processor.prepare(new Uint8Array([1, 2]), 'image/tiff', { maxWidth: 20, maxHeight: 20, maxBytes: 100 })).toBeUndefined();
  });

  it('uses the explicitly injected decoder and propagates loader failure', async () => {
    const image: NativeImageHandle = {
      isEmpty: () => false,
      getSize: () => ({ width: 1, height: 1 }),
      resize: () => image,
      toJPEG: () => Buffer.from([5]),
      toPNG: () => Buffer.from([5]),
    };
    configureNativeImageLoader(async () => ({ createFromBuffer: () => image }));
    const result = await createWorkerImageProcessor().prepare(new Uint8Array([1, 2]), 'image/tiff', { maxWidth: 20, maxHeight: 20, maxBytes: 100 });
    expect(result).toMatchObject({ data: 'BQ==', mimeType: 'image/jpeg', convertedFrom: 'image/tiff' });
    configureNativeImageLoader(async () => { throw new Error('host decoder unavailable'); });
    await expect(loadNativeImageBackend()).rejects.toThrow('host decoder unavailable');
  });

  it('installs media and document handlers through a structural host interface', async () => {
    const handlers = new Map<string, (request: Request) => Response | Promise<Response>>();
    const host: ProtocolSession = { protocol: { handle: (scheme, handler) => { handlers.set(scheme, handler); } } };
    handleChatMediaProtocol(host, '/unused');
    handleDocProtocol(host, { pdfjsAssetsDir: '/unused', resolveSessionFile: () => undefined });
    expect((await handlers.get('opc-media')!(new Request('opc-media://asset/missing'))).status).toBe(404);
    expect((await handlers.get('opc-doc')!(new Request('opc-doc://asset/missing'))).status).toBe(404);
  });
});
